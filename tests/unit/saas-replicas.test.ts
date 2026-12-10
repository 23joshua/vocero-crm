import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRateLimit } from "@/lib/rate-limit";
import { multiReplicaEnabled } from "@/server/replicas/flag";
import { limitar, resetLimiteCompartido, ventanaFija } from "@/server/replicas/limite";
import { esHuerfana, iniciarLatido } from "@/server/lab/latido";
import {
  avisoEnLinea,
  instancia,
  MAX_NOTIFY_BYTES,
  recibirAviso,
  subscribe,
  type SseEvent,
} from "@/server/events/bus";

/**
 * saas-08 (B4) — Varias réplicas sobre la misma base.
 * Se prueba sin Postgres: la base se inyecta.
 */

afterEach(() => {
  delete process.env.MULTI_REPLICA;
  resetRateLimit();
  resetLimiteCompartido();
});

describe("bandera MULTI_REPLICA", () => {
  it("apagada por defecto", () => {
    expect(multiReplicaEnabled({})).toBe(false);
    expect(multiReplicaEnabled({ MULTI_REPLICA: "on" })).toBe(true);
  });
});

describe("límites de pedidos compartidos", () => {
  const opts = { windowMs: 60_000, max: 2 };

  it("apagada: cuenta en memoria como siempre", async () => {
    const contador = vi.fn();
    const r = [1, 2, 3].map(() => limitar("k1", opts, { enabled: false, contador, now: 1000 }));
    const res = await Promise.all(r);
    expect(res.map((x) => x.allowed)).toEqual([true, true, false]);
    expect(contador).not.toHaveBeenCalled();
  });

  it("encendida: el contador de Postgres decide (compartido entre réplicas)", async () => {
    let n = 0;
    const contador = vi.fn(async () => ++n);
    const limpiar = vi.fn(async () => {});
    const deps = { enabled: true, contador, limpiar, now: 125_000 };
    const res = [await limitar("k2", opts, deps), await limitar("k2", opts, deps), await limitar("k2", opts, deps)];
    expect(res).toEqual([
      { allowed: true, remaining: 1 },
      { allowed: true, remaining: 0 },
      { allowed: false, remaining: 0 },
    ]);
    const { inicio, fin } = ventanaFija(125_000, 60_000);
    expect(contador).toHaveBeenCalledWith("k2", inicio, fin);
    expect(inicio.getTime()).toBe(120_000);
    expect(fin.getTime()).toBe(180_000);
    expect(limpiar).toHaveBeenCalledTimes(1); // como mucho una por minuto
  });

  it("si la base falla, cae a memoria sin lanzar", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const contador = vi.fn(async () => {
      throw new Error("sin base");
    });
    const r = await limitar("k3", opts, { enabled: true, contador, now: 5000 });
    expect(r.allowed).toBe(true);
  });
});

describe("latido del Laboratorio", () => {
  const ahora = new Date("2026-12-09T12:00:00Z");
  const hace = (ms: number) => new Date(ahora.getTime() - ms);

  it("solo es huérfana la que lleva más de 2 min sin latir", () => {
    expect(esHuerfana({ latidoAt: hace(30_000), startedAt: hace(3_600_000) }, ahora)).toBe(false);
    expect(esHuerfana({ latidoAt: hace(150_000), startedAt: hace(3_600_000) }, ahora)).toBe(true);
    expect(esHuerfana({ latidoAt: null, startedAt: hace(10_000) }, ahora)).toBe(false);
    expect(esHuerfana({ latidoAt: null, startedAt: hace(300_000) }, ahora)).toBe(true);
  });

  it("late mientras corre y el temporizador se limpia al terminar", async () => {
    vi.useFakeTimers();
    const latir = vi.fn(async () => {});
    const detener = iniciarLatido("run_1", "org_1", { latir, intervaloMs: 1000 });
    await vi.advanceTimersByTimeAsync(3500);
    expect(latir).toHaveBeenCalledTimes(3);
    expect(latir).toHaveBeenCalledWith("run_1", "org_1");
    detener();
    detener(); // idempotente
    await vi.advanceTimersByTimeAsync(5000);
    expect(latir).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});

describe("tiempo real entre réplicas (LISTEN/NOTIFY)", () => {
  const evento: SseEvent = { type: "booking.updated", data: { bookingId: "bk_1" } };

  it("un evento chico viaja entero; uno grande no cabe en un NOTIFY", () => {
    const chico = avisoEnLinea("org_1", evento, "otra");
    expect(JSON.parse(chico!)).toEqual({ o: "otra", org: "org_1", e: evento });
    const grande: SseEvent = { type: "note.new", data: { conversationId: "cv_1", note: "x".repeat(MAX_NOTIFY_BYTES) } };
    expect(avisoEnLinea("org_1", grande, "otra")).toBeNull();
  });

  it("el aviso de OTRA réplica llega a los suscriptores de su negocio, y solo a ellos", async () => {
    const delA = vi.fn();
    const delB = vi.fn();
    const offA = subscribe("org_a", delA);
    const offB = subscribe("org_b", delB);
    expect(await recibirAviso(JSON.stringify({ o: "otra", org: "org_a", e: evento }))).toBe(true);
    expect(delA).toHaveBeenCalledWith(evento);
    expect(delB).not.toHaveBeenCalled();
    offA();
    offB();
  });

  it("lo que esta réplica publicó no se re-emite (ya salió en local)", async () => {
    const oyente = vi.fn();
    const off = subscribe("org_a", oyente);
    expect(await recibirAviso(JSON.stringify({ o: instancia(), org: "org_a", e: evento }))).toBe(false);
    expect(oyente).not.toHaveBeenCalled();
    off();
  });

  it("un evento grande se lee de bus_evento con su negocio; basura no rompe", async () => {
    const oyente = vi.fn();
    const off = subscribe("org_a", oyente);
    const leer = vi.fn(async () => evento);
    expect(await recibirAviso(JSON.stringify({ o: "otra", org: "org_a", id: "bev_1" }), leer)).toBe(true);
    expect(leer).toHaveBeenCalledWith("org_a", "bev_1");
    expect(oyente).toHaveBeenCalledWith(evento);
    expect(await recibirAviso("no es json")).toBe(false);
    expect(await recibirAviso(JSON.stringify({ o: "otra", org: "org_a", id: "bev_x" }), async () => null)).toBe(false);
    off();
  });
});
