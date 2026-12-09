import { afterEach, describe, expect, it, vi } from "vitest";
import { firmarDodo, TOLERANCIA_FIRMA_S, verificarFirmaDodo } from "@/server/billing/firma";
import {
  accionDeEvento,
  cuerpoWebhook,
  datosDeSuscripcion,
  decidirReclamo,
  estadoPorEvento,
  instanteDelEvento,
  RECLAMO_VENCIDO_MS,
} from "@/server/billing/eventos";
import { ofertaDeCheckout, precioCoincide } from "@/server/billing/checkout";
import { precioDeProducto } from "@/server/billing/dodo";
import { baseDodo, dodoActivo, entornoDodo } from "@/server/billing/flag";
import { recibirWebhookDodo } from "@/server/billing/webhook";
import type { Plan } from "@/server/saas/planes";

/**
 * saas-05 — Cobro con Dodo Payments (conector opcional).
 *
 * Lo que se protege:
 * - Solo un webhook firmado con el secreto, dentro de 300 s, cambia algo.
 * - Qué evento activa el plan y cuál lo devuelve al por defecto.
 * - La idempotencia: un webhook-id procesado no se repite.
 * - Un plan sin precio o sin producto no se compra (los precios no se inventan).
 * - Apagado (sin SAAS o sin credenciales), todo es 404.
 */

const SECRETO = `whsec_${Buffer.from("secreto-de-prueba-de-32-bytes!!!").toString("base64")}`;
const AHORA = Date.UTC(2026, 11, 9, 12, 0, 0);
const TS = String(Math.floor(AHORA / 1000));
const CUERPO = JSON.stringify({ type: "subscription.active", data: { subscription_id: "sub_1" } });

describe("firma Standard Webhooks", () => {
  const base = { secreto: SECRETO, webhookId: "msg_1", timestamp: TS, cuerpo: CUERPO, ahoraMs: AHORA };

  it("una firma válida pasa", () => {
    const firma = firmarDodo(SECRETO, "msg_1", TS, CUERPO);
    expect(firma).toMatch(/^v1,/);
    expect(verificarFirmaDodo({ ...base, firma })).toEqual({ ok: true });
  });

  it("vale si cualquiera de las firmas (rotación) coincide", () => {
    const buena = firmarDodo(SECRETO, "msg_1", TS, CUERPO);
    expect(verificarFirmaDodo({ ...base, firma: `v1,AAAA ${buena}` })).toEqual({ ok: true });
  });

  it("un cuerpo adulterado no pasa", () => {
    const firma = firmarDodo(SECRETO, "msg_1", TS, CUERPO);
    const adulterado = CUERPO.replace("sub_1", "sub_2");
    expect(verificarFirmaDodo({ ...base, cuerpo: adulterado, firma })).toEqual({ ok: false, motivo: "firma_invalida" });
  });

  it("otro webhook-id, otro secreto u otra versión no pasan", () => {
    const firma = firmarDodo(SECRETO, "msg_1", TS, CUERPO);
    expect(verificarFirmaDodo({ ...base, webhookId: "msg_2", firma }).ok).toBe(false);
    const otro = `whsec_${Buffer.from("otro-secreto").toString("base64")}`;
    expect(verificarFirmaDodo({ ...base, firma: firmarDodo(otro, "msg_1", TS, CUERPO) }).ok).toBe(false);
    expect(verificarFirmaDodo({ ...base, firma: firma.replace("v1,", "v2,") }).ok).toBe(false);
  });

  it("fuera de la tolerancia de 300 s no pasa, aunque la firma sea buena", () => {
    for (const desfase of [TOLERANCIA_FIRMA_S + 1, -(TOLERANCIA_FIRMA_S + 1)]) {
      const ts = String(Number(TS) - desfase);
      const firma = firmarDodo(SECRETO, "msg_1", ts, CUERPO);
      expect(verificarFirmaDodo({ ...base, timestamp: ts, firma })).toEqual({ ok: false, motivo: "fuera_de_tiempo" });
    }
    const justo = String(Number(TS) - TOLERANCIA_FIRMA_S);
    expect(verificarFirmaDodo({ ...base, timestamp: justo, firma: firmarDodo(SECRETO, "msg_1", justo, CUERPO) }).ok).toBe(true);
  });

  it("sin cabeceras, o con un timestamp que no es un número", () => {
    expect(verificarFirmaDodo({ ...base, firma: null })).toEqual({ ok: false, motivo: "sin_cabeceras" });
    expect(verificarFirmaDodo({ ...base, webhookId: "", firma: "v1,x" })).toEqual({ ok: false, motivo: "sin_cabeceras" });
    expect(verificarFirmaDodo({ ...base, timestamp: "abc", firma: "v1,x" })).toEqual({ ok: false, motivo: "fuera_de_tiempo" });
  });
});

describe("mapeo de eventos", () => {
  it("active y renewed activan; on_hold, cancelled y expired restringen", () => {
    expect(accionDeEvento("subscription.active")).toBe("activar");
    expect(accionDeEvento("subscription.renewed")).toBe("activar");
    for (const t of ["subscription.on_hold", "subscription.cancelled", "subscription.expired", "subscription.failed", "subscription.paused"]) {
      expect(accionDeEvento(t)).toBe("restringir");
    }
  });

  it("plan_changed y updated solo registran; lo demás se ignora", () => {
    expect(accionDeEvento("subscription.plan_changed")).toBe("registrar");
    expect(accionDeEvento("subscription.updated")).toBe("registrar");
    expect(accionDeEvento("payment.succeeded")).toBe("ignorar");
    expect(accionDeEvento("algo.nuevo")).toBe("ignorar");
  });

  it("el estado por evento cuando data.status no viene", () => {
    expect(estadoPorEvento("subscription.cancelled")).toBe("cancelled");
    expect(estadoPorEvento("subscription.renewed")).toBe("active");
  });

  it("lee la suscripción, la metadata y el fin del periodo", () => {
    const d = datosDeSuscripcion({
      subscription_id: "sub_9",
      status: "active",
      product_id: "pdt_1",
      customer: { customer_id: "cus_1", email: "a@b.c" },
      metadata: { organization_id: "org_1", plan_id: "plan_essencial", ciclo: "anual" },
      next_billing_date: "2027-01-09T00:00:00Z",
    });
    expect(d).toMatchObject({
      suscripcionId: "sub_9",
      estado: "active",
      productoId: "pdt_1",
      clienteId: "cus_1",
      organizationId: "org_1",
      planId: "plan_essencial",
      ciclo: "anual",
    });
    expect(d.periodoFin?.toISOString()).toBe("2027-01-09T00:00:00.000Z");
    // Respaldo del fin del periodo y ciclo desconocido.
    const e = datosDeSuscripcion({ current_period_end: "2027-02-01T00:00:00Z", metadata: { ciclo: "semanal" } });
    expect(e.periodoFin?.toISOString()).toBe("2027-02-01T00:00:00.000Z");
    expect(e.ciclo).toBeNull();
    expect(datosDeSuscripcion(null).suscripcionId).toBeNull();
  });

  it("el cuerpo se valida con Zod y el instante sale del cuerpo o de la cabecera", () => {
    expect(cuerpoWebhook.safeParse({ type: "" }).success).toBe(false);
    expect(cuerpoWebhook.safeParse({ type: "subscription.active", data: [] }).success).toBe(false);
    expect(instanteDelEvento("2026-12-09T12:00:00Z", "0").toISOString()).toBe("2026-12-09T12:00:00.000Z");
    expect(instanteDelEvento(null, TS).getTime()).toBe(AHORA);
    expect(instanteDelEvento(Number(TS), "0").getTime()).toBe(AHORA);
  });
});

describe("idempotencia (decisión ante un webhook-id ya visto)", () => {
  const ahora = new Date(AHORA);
  it("procesado → duplicado; fallido → reintentar", () => {
    expect(decidirReclamo({ estado: "procesado", updatedAt: ahora }, ahora)).toBe("duplicado");
    expect(decidirReclamo({ estado: "fallido", updatedAt: ahora }, ahora)).toBe("reintentar");
  });
  it("procesando reciente → en curso; procesando viejo → reintentar", () => {
    expect(decidirReclamo({ estado: "procesando", updatedAt: ahora }, ahora)).toBe("en_curso");
    const viejo = new Date(AHORA - RECLAMO_VENCIDO_MS - 1);
    expect(decidirReclamo({ estado: "procesando", updatedAt: viejo }, ahora)).toBe("reintentar");
  });
});

const PLAN: Plan = {
  id: "plan_essencial",
  nombre: "Essencial",
  porDefecto: false,
  orden: 2,
  activo: true,
  mensajesMes: 1,
  usuarios: 1,
  iaMes: 1,
  laboratorioMes: 1,
  precoMensalUsd: 29,
  precoAnualUsd: 290,
  dodoProdutoMensal: "pdt_m",
  dodoProdutoAnual: "pdt_a",
};

describe("checkout", () => {
  it("con precio y producto en el ciclo, se ofrece", () => {
    expect(ofertaDeCheckout(PLAN, "mensal")).toEqual({ ok: true, productoId: "pdt_m", precioUsd: 29 });
    expect(ofertaDeCheckout(PLAN, "anual")).toEqual({ ok: true, productoId: "pdt_a", precioUsd: 290 });
  });

  it("se rechaza sin precio («por definir»), sin producto, inactivo o por defecto", () => {
    expect(ofertaDeCheckout({ ...PLAN, precoMensalUsd: null }, "mensal")).toMatchObject({ ok: false, code: "sin_precio" });
    expect(ofertaDeCheckout({ ...PLAN, precoAnualUsd: 0 }, "anual")).toMatchObject({ ok: false, code: "sin_precio" });
    expect(ofertaDeCheckout({ ...PLAN, dodoProdutoAnual: null }, "anual")).toMatchObject({ ok: false, code: "sin_producto" });
    expect(ofertaDeCheckout({ ...PLAN, dodoProdutoMensal: "  " }, "mensal")).toMatchObject({ ok: false, code: "sin_producto" });
    expect(ofertaDeCheckout({ ...PLAN, activo: false }, "mensal")).toMatchObject({ ok: false, code: "plan_inactivo" });
    expect(ofertaDeCheckout({ ...PLAN, porDefecto: true }, "mensal")).toMatchObject({ ok: false, code: "plan_por_defecto" });
    // Un ciclo sin precio no impide el otro.
    expect(ofertaDeCheckout({ ...PLAN, precoAnualUsd: null }, "mensal").ok).toBe(true);
  });

  it("el precio de Dodo tiene que ser el del plan; uno ilegible no bloquea", () => {
    expect(precioCoincide({ importeUsd: 29, moneda: "USD" }, 29)).toBe(true);
    expect(precioCoincide({ importeUsd: 30, moneda: "USD" }, 29)).toBe(false);
    expect(precioCoincide({ importeUsd: 29, moneda: "EUR" }, 29)).toBe(false);
    expect(precioCoincide(null, 29)).toBe(true);
  });

  it("lee el precio del producto en centavos, en las formas que usa la JSBM", () => {
    expect(precioDeProducto({ price: { price: 2900, currency: "usd" } })).toEqual({ importeUsd: 29, moneda: "USD" });
    expect(precioDeProducto({ price_detail: { price: 29000, currency: "USD" } })).toEqual({ importeUsd: 290, moneda: "USD" });
    expect(precioDeProducto({ price: 1999, currency: "USD" })).toEqual({ importeUsd: 19.99, moneda: "USD" });
    expect(precioDeProducto({ price: {} })).toBeNull();
    expect(precioDeProducto(null)).toBeNull();
  });
});

describe("bandera del conector", () => {
  const completo = { SAAS: "on", DODO_API_KEY: "k", DODO_WEBHOOK_SECRET: SECRETO };
  it("solo con SAAS y las dos credenciales", () => {
    expect(dodoActivo(completo)).toBe(true);
    expect(dodoActivo({ ...completo, SAAS: "" })).toBe(false);
    expect(dodoActivo({ ...completo, DODO_API_KEY: "" })).toBe(false);
    expect(dodoActivo({ ...completo, DODO_WEBHOOK_SECRET: "REEMPLAZA_CON_whsec" })).toBe(false);
    expect(dodoActivo({ ...completo, DODO_ENVIRONMENT: "produccion" })).toBe(false);
  });
  it("test_mode por defecto, y la base de cada entorno", () => {
    expect(entornoDodo({})).toBe("test_mode");
    expect(baseDodo({})).toBe("https://test.dodopayments.com");
    expect(baseDodo({ DODO_ENVIRONMENT: "live_mode" })).toBe("https://live.dodopayments.com");
    expect(baseDodo({ DODO_BASE_URL: "http://localhost:3101/api/dev/dodo-mock/" })).toBe(
      "http://localhost:3101/api/dev/dodo-mock"
    );
  });
});

describe("webhook sin tocar la base", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sin secreto: 404", async () => {
    vi.stubEnv("DODO_WEBHOOK_SECRET", "");
    const r = await recibirWebhookDodo(CUERPO, new Headers());
    expect(r.status).toBe(404);
  });

  it("firma adulterada: 401; sin cabeceras: 400", async () => {
    vi.stubEnv("DODO_WEBHOOK_SECRET", SECRETO);
    const ts = String(Math.floor(Date.now() / 1000));
    const h = new Headers({
      "webhook-id": "msg_x",
      "webhook-timestamp": ts,
      "webhook-signature": firmarDodo(SECRETO, "msg_x", ts, CUERPO),
    });
    expect((await recibirWebhookDodo(CUERPO.replace("sub_1", "sub_666"), h)).status).toBe(401);
    expect((await recibirWebhookDodo(CUERPO, new Headers())).status).toBe(400);
  });
});
