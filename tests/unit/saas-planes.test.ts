import { afterEach, describe, expect, it } from "vitest";
import { envAiProvider } from "@/lib/ai/provider";
import { esSuperAdmin } from "@/server/saas/admin";
import {
  PLANES_INICIALES,
  agentePuedeContestar,
  agotados,
  avisoDePlan,
  cabe,
  inicioDelPeriodo,
  mensajeDeLimite,
  periodoDe,
  type Limites,
  type Uso,
} from "@/server/saas/limites";
import {
  agenteDentroDelPlan,
  contarMensaje,
  contarPedidoIa,
  medidaEnEnteros,
  verificarLimite,
} from "@/server/saas/planes";
import { avisoPlanDe } from "@/server/saas/aviso";

/**
 * saas-03 — Planes y límites.
 *
 * Lo que se protege:
 * - Apagado (instancia de un negocio), nada cuenta ni bloquea, y no se toca
 *   la base.
 * - Al pasarse se para SOLO lo que cuesta: el agente (mensajes o IA), el
 *   Laboratorio y las cuentas nuevas. El aviso de arriba sale solo cuando el
 *   agente se paró.
 * - La llave de IA del entorno sirve igual con y sin SAAS (saas-04: en el
 *   SaaS es la de la plataforma; ver saas-ia-plataforma.test.ts).
 */

const limites: Limites = { mensajesMes: 10, usuarios: 2, iaMes: 20, laboratorioMes: 1 };
const vacio: Uso = { mensajesMes: 0, usuarios: 1, iaMes: 0, laboratorioMes: 0 };

describe("límites (puro)", () => {
  it("cabe hasta el tope, inclusive; null es sin límite", () => {
    expect(cabe(limites, { ...vacio, mensajesMes: 9 }, "mensajesMes")).toBe(true);
    expect(cabe(limites, { ...vacio, mensajesMes: 10 }, "mensajesMes")).toBe(false);
    expect(cabe({ ...limites, mensajesMes: null }, { ...vacio, mensajesMes: 1e9 }, "mensajesMes")).toBe(true);
    expect(cabe({ ...limites, usuarios: 0 }, { ...vacio, usuarios: 0 }, "usuarios")).toBe(false);
  });

  it("el agente necesita mensajes Y IA", () => {
    expect(agentePuedeContestar(limites, vacio)).toBe(true);
    expect(agentePuedeContestar(limites, { ...vacio, mensajesMes: 10 })).toBe(false);
    expect(agentePuedeContestar(limites, { ...vacio, iaMes: 20 })).toBe(false);
    // Usuarios o Laboratorio en el tope no paran al agente.
    expect(agentePuedeContestar(limites, { ...vacio, usuarios: 2, laboratorioMes: 1 })).toBe(true);
  });

  it("agotados lista lo que ya no admite ni uno más", () => {
    expect(agotados(limites, vacio)).toEqual([]);
    expect(agotados(limites, { ...vacio, usuarios: 2, iaMes: 20 })).toEqual(["usuarios", "iaMes"]);
  });

  it("el aviso de arriba sale solo cuando el agente se paró", () => {
    expect(avisoDePlan(limites, { ...vacio, usuarios: 2, laboratorioMes: 1 })).toBeNull();
    const aviso = avisoDePlan(limites, { ...vacio, mensajesMes: 10 });
    expect(aviso).toContain("mensagens enviadas este mês");
    expect(aviso).toContain("O agente deixou de responder");
  });

  it("mensaje claro con el tope", () => {
    expect(mensajeDeLimite("usuarios", 2)).toBe(
      "O seu plano chegou ao limite de utilizadores (2). Mude de plano para continuar."
    );
  });

  it("el mes es el de UTC", () => {
    const f = new Date("2026-12-31T23:30:00Z");
    expect(periodoDe(f)).toBe("2026-12");
    expect(inicioDelPeriodo(f).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(periodoDe(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01");
  });

  it("planes iniciales: exactamente uno por defecto, ids únicos", () => {
    expect(PLANES_INICIALES.filter((p) => p.porDefecto)).toHaveLength(1);
    expect(new Set(PLANES_INICIALES.map((p) => p.id)).size).toBe(PLANES_INICIALES.length);
  });

  it("saas-05 — Teste (por defecto), Essencial, Crescimento y Escala, con límites crecientes", () => {
    expect(PLANES_INICIALES.map((p) => [p.id, p.nombre])).toEqual([
      ["plan_teste", "Teste"],
      ["plan_essencial", "Essencial"],
      ["plan_crescimento", "Crescimento"],
      ["plan_escala", "Escala"],
    ]);
    expect(PLANES_INICIALES.find((p) => p.porDefecto)?.id).toBe("plan_teste");
    for (const r of ["mensajesMes", "usuarios", "iaMes", "laboratorioMes"] as const) {
      const topes = PLANES_INICIALES.map((p) => p[r] ?? Infinity);
      expect([...topes].sort((a, b) => a - b)).toEqual(topes);
    }
  });

  it("saas-05 — los precios nunca se inventan: todos «por definir» (null)", () => {
    for (const p of PLANES_INICIALES) {
      expect(p.precoMensalUsd).toBeNull();
      expect(p.precoAnualUsd).toBeNull();
    }
  });
});

describe("con SAAS apagada nada cuenta ni bloquea (sin tocar la base)", () => {
  it("verificar, despachar, contar y avisar son no-op", async () => {
    delete process.env.SAAS;
    await expect(verificarLimite("org_x", "usuarios")).resolves.toEqual({ ok: true });
    await expect(agenteDentroDelPlan("org_x")).resolves.toBe(true);
    await expect(contarMensaje("org_x")).resolves.toBeUndefined();
    await expect(contarPedidoIa("org_x", { tokens: 10, custoUsd: 0.01 })).resolves.toBeUndefined();
    await expect(avisoPlanDe("org_x")).resolves.toBeNull();
  });
});

describe("saas-05 — medida de IA", () => {
  it("tokens enteros y costo en micro-dólares; lo raro cuenta como cero", () => {
    expect(medidaEnEnteros()).toEqual({ tokens: 0, micros: 0 });
    expect(medidaEnEnteros({ tokens: 1234, custoUsd: 0.0021 })).toEqual({ tokens: 1234, micros: 2100 });
    expect(medidaEnEnteros({ tokens: 10.6, custoUsd: null })).toEqual({ tokens: 11, micros: 0 });
    expect(medidaEnEnteros({ tokens: -5, custoUsd: -1 })).toEqual({ tokens: 0, micros: 0 });
    expect(medidaEnEnteros({ tokens: Number.NaN, custoUsd: Number.POSITIVE_INFINITY })).toEqual({ tokens: 0, micros: 0 });
  });
});

describe("super-administrador", () => {
  it("solo los correos de SAAS_ADMINS, sin distinguir mayúsculas, y solo con SAAS", () => {
    const env = { SAAS: "on", SAAS_ADMINS: " Owens@Ejemplo.com , otro@x.com" };
    expect(esSuperAdmin("owens@ejemplo.com", env)).toBe(true);
    expect(esSuperAdmin("OTRO@x.com", env)).toBe(true);
    expect(esSuperAdmin("intruso@x.com", env)).toBe(false);
    expect(esSuperAdmin(null, env)).toBe(false);
    expect(esSuperAdmin("owens@ejemplo.com", { SAAS_ADMINS: "owens@ejemplo.com" })).toBe(false);
    expect(esSuperAdmin("x@x.com", { SAAS: "on" })).toBe(false);
  });
});

describe("la llave de IA del entorno", () => {
  const original = { ...process.env };
  afterEach(() => {
    for (const k of ["SAAS", "OPENROUTER_API_TOKEN", "OPENROUTER_MODEL"]) {
      if (original[k] === undefined) delete process.env[k];
      else process.env[k] = original[k];
    }
  });

  it("sirve en la instancia de un negocio y, en el SaaS, es la de la plataforma", () => {
    process.env.OPENROUTER_API_TOKEN = "sk-or-entorno-0000";
    process.env.OPENROUTER_MODEL = "modelo/x";
    delete process.env.SAAS;
    expect(envAiProvider()?.source).toBe("env");
    process.env.SAAS = "on";
    expect(envAiProvider()?.source).toBe("env");
  });
});
