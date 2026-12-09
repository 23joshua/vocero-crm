import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { estadoIaDe, resolveAiProvider } from "@/lib/ai/provider";
import { settingsSections } from "@/lib/nav";
import { avisoIaDe } from "@/server/ai/aviso";
import { sinAjustesIa } from "@/server/ia-plataforma/guardia";
import { guideFrom } from "@/server/onboarding/guide";
import type { OnboardingStatus } from "@/server/onboarding/status";

/**
 * saas-04 — En el SaaS la IA la pone la plataforma (decisión del dueño,
 * 2026-12-09): el agente queda listo sin que el negocio configure nada.
 *
 * Lo que se protege:
 * - Con SAAS, todo negocio piensa con la llave del entorno, sin leer (ni
 *   mezclar) llaves guardadas por organización.
 * - Ajustes → IA no existe en el SaaS (ni la pantalla, ni la API, ni el
 *   enlace, ni los pasos de la guía, ni la franja que manda allá).
 */

const KEYS = ["SAAS", "OPENROUTER_API_TOKEN", "OPENROUTER_MODEL", "OPENROUTER_BASE_URL"] as const;
const original = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

beforeEach(() => {
  process.env.SAAS = "on";
  process.env.OPENROUTER_API_TOKEN = "sk-or-plataforma-1234";
  process.env.OPENROUTER_MODEL = "modelo/plataforma";
  delete process.env.OPENROUTER_BASE_URL;
});

afterEach(() => {
  for (const k of KEYS) {
    if (original[k] === undefined) delete process.env[k];
    else process.env[k] = original[k];
  }
});

describe("la llave de la plataforma", () => {
  it("todo negocio piensa con la llave del entorno (sin tocar la base)", async () => {
    const r = await resolveAiProvider("org_cualquiera");
    expect(r.ok && r.provider.source).toBe("env");
    expect(r.ok && r.provider.model).toBe("modelo/plataforma");
    await expect(estadoIaDe("org_cualquiera")).resolves.toMatchObject({ activa: true, origen: "env" });
  });

  it("sin llave en el entorno, la IA no está activa (y el negocio no ve franja)", async () => {
    delete process.env.OPENROUTER_API_TOKEN;
    await expect(estadoIaDe("org_cualquiera")).resolves.toMatchObject({ activa: false });
    await expect(avisoIaDe("org_cualquiera")).resolves.toBeNull();
  });
});

describe("Ajustes → IA no existe en el SaaS", () => {
  it("la API responde 404", async () => {
    const h = sinAjustesIa(async () => new Response("ok"));
    expect((await h()).status).toBe(404);
    delete process.env.SAAS;
    expect((await h()).status).toBe(200);
  });

  it("sin enlace «IA», y sin sección Agente vacía", () => {
    const saas = settingsSections({ plan: true });
    expect(saas.flatMap((s) => s.links).some((l) => l.href === "/settings/ai")).toBe(false);
    expect(saas.some((s) => s.links.length === 0)).toBe(false);
    const instancia = settingsSections({});
    expect(instancia.flatMap((s) => s.links).some((l) => l.href === "/settings/ai")).toBe(true);
  });

  it("la guía no pide vincular IA ni conectar el agente", () => {
    const status: OnboardingStatus = {
      enabled: false,
      steps: (["profile", "ai", "whatsapp", "brain", "calendar"] as const).map((key) => ({
        key,
        label: key,
        status: key === "calendar" ? "not_applicable" : "pending",
        nextAction: null,
        href: null,
        problem: null,
      })),
    } as unknown as OnboardingStatus;
    const claves = guideFrom(status, { plataforma: true }).steps.map((s) => s.key);
    expect(claves).toEqual(["agent", "whatsapp"]);
    expect(guideFrom(status, { plataforma: false }).steps.map((s) => s.key)).toEqual([
      "agent",
      "ai",
      "whatsapp",
      "brain",
    ]);
  });
});

import { medirRespuestaIa } from "@/server/ia-plataforma/medida";

describe("medirRespuestaIa", () => {
  it("lee tokens y costo del usage de OpenRouter", () => {
    expect(medirRespuestaIa(JSON.stringify({ usage: { total_tokens: 120, cost: 0.00042 } }))).toEqual({
      tokens: 120,
      custoUsd: 0.00042,
    });
  });
  it("sin total, suma prompt + completion; sin cost, null", () => {
    expect(medirRespuestaIa(JSON.stringify({ usage: { prompt_tokens: 70, completion_tokens: 30 } }))).toEqual({
      tokens: 100,
      custoUsd: null,
    });
  });
  it("stream SSE: el último evento con usage", () => {
    const sse = 'data: {"choices":[]}\n\ndata: {"usage":{"total_tokens":9,"cost":0.1}}\n\ndata: [DONE]\n';
    expect(medirRespuestaIa(sse)).toEqual({ tokens: 9, custoUsd: 0.1 });
  });
  it("cuerpo raro o sin usage: vacío, sin lanzar", () => {
    expect(medirRespuestaIa("no es json")).toEqual({ tokens: 0, custoUsd: null });
    expect(medirRespuestaIa(JSON.stringify({ usage: { total_tokens: -5, cost: "x" } }))).toEqual({
      tokens: 0,
      custoUsd: null,
    });
  });
});
