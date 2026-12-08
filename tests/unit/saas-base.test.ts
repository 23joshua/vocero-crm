import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { decidirAlta } from "@/server/auth/on-signup";
import { isPublicSignupAllowed } from "@/server/auth/registration";
import { aparienciaDelNegocio } from "@/server/apariencia";
import { requireBotKey, resolveInstanceOrg, resetInstanceOrgCache } from "@/server/bot/auth";
import { getBrandingContext } from "@/server/branding";
import { leerConfigDespacho } from "@/server/brains/config";
import {
  DOMINIO_CREDENCIAL,
  credencialDelCerebro,
  leerSecretoDespliegue,
} from "@/server/brains/credencial";
import { parseSaasFlag, saasEnabled } from "@/server/saas/flag";

/**
 * saas-01 — La base del SaaS: varios negocios en una instancia.
 *
 * Lo que se protege:
 * - Apagado, nada cambia (la instancia de un negocio sigue igual).
 * - Encendido, nada actúa sobre «la primera organización» de la base: ni
 *   `/api/bot/*`, ni `resolveInstanceOrg()`, ni la marca del login.
 * - La credencial del cerebro compartido sale IGUAL que en Nea
 *   (`app/multiorg.py`). Los valores esperados se calcularon aparte, con la
 *   biblioteca estándar de Python, no con este código.
 */

const SECRETO = "segredo-de-teste-do-despliegue-0123456789";
const URL_NEA = "http://nea:8000/vocero/dispatch";
const LLAVE_BOT = "k".repeat(32);

describe("bandera SAAS", () => {
  it("apagada por defecto y con los mismos valores que las demás banderas", () => {
    expect(parseSaasFlag(undefined)).toBe(false);
    expect(parseSaasFlag("")).toBe(false);
    expect(parseSaasFlag("off")).toBe(false);
    for (const v of ["on", "1", "true", "sí", " ON "]) expect(parseSaasFlag(v)).toBe(true);
    expect(saasEnabled({})).toBe(false);
    expect(saasEnabled({ SAAS: "on" })).toBe(true);
  });
});

describe("credencialDelCerebro", () => {
  it("coincide con la derivación de Nea (valores calculados en Python)", () => {
    expect(DOMINIO_CREDENCIAL).toBe("vocero:cerebro:v1");
    expect(credencialDelCerebro(SECRETO, "org_abc123")).toBe(
      "ns8-fAgfhyYDdx3aKth1DCTeplazwN9cJZgsXcTIC60"
    );
    expect(credencialDelCerebro(SECRETO, "org_XYZ")).toBe(
      "-VKYhSPDb_PJQdvbEfeSrFxQXpdR7AaelMKHwyldiH0"
    );
  });

  it("base64url sin relleno, y distinta por organización", () => {
    const a = credencialDelCerebro(SECRETO, "org_a");
    const b = credencialDelCerebro(SECRETO, "org_b");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("sin organización no deriva nada", () => {
    expect(() => credencialDelCerebro(SECRETO, "")).toThrow();
  });

  it("un secreto corto cuenta como ausente", () => {
    expect(leerSecretoDespliegue({})).toBeNull();
    expect(leerSecretoDespliegue({ BRAIN_DEPLOYMENT_SECRET: "x".repeat(31) })).toBeNull();
    expect(leerSecretoDespliegue({ BRAIN_DEPLOYMENT_SECRET: SECRETO })).toBe(SECRETO);
  });
});

describe("despacho en el SaaS", () => {
  it("apagado: firma con BOT_API_KEY, como siempre", () => {
    const c = leerConfigDespacho({
      BRAIN_DISPATCH_URL: URL_NEA,
      BOT_API_KEY: LLAVE_BOT,
      BRAIN_DEPLOYMENT_SECRET: SECRETO,
    });
    expect(c).toMatchObject({ active: true, secret: LLAVE_BOT });
  });

  it("encendido: firma con el secreto del despliegue e ignora BOT_API_KEY", () => {
    const c = leerConfigDespacho({
      SAAS: "on",
      BRAIN_DISPATCH_URL: URL_NEA,
      BOT_API_KEY: LLAVE_BOT,
      BRAIN_DEPLOYMENT_SECRET: SECRETO,
    });
    expect(c).toMatchObject({ active: true, secret: SECRETO });
  });

  it("encendido sin secreto del despliegue: inactivo aunque haya BOT_API_KEY", () => {
    const c = leerConfigDespacho({
      SAAS: "on",
      BRAIN_DISPATCH_URL: URL_NEA,
      BOT_API_KEY: LLAVE_BOT,
    });
    expect(c).toEqual({ active: false, host: "nea:8000", problem: "sin_llave" });
  });
});

describe("altas", () => {
  it("instancia de un negocio: solo la primera alta crea organización", () => {
    expect(decidirAlta({ saas: false, interna: false })).toBe("primera_de_la_instancia");
    expect(decidirAlta({ saas: false, interna: true })).toBe("primera_de_la_instancia");
  });

  it("SaaS: el alta pública es un negocio nuevo; la de equipo, ninguno", () => {
    expect(decidirAlta({ saas: true, interna: false })).toBe("negocio_nuevo");
    expect(decidirAlta({ saas: true, interna: true })).toBe("ninguna");
  });
});

describe("con SAAS=on nada actúa sobre «la única organización»", () => {
  const original = { SAAS: process.env.SAAS, BOT_API_KEY: process.env.BOT_API_KEY };

  beforeEach(() => {
    process.env.SAAS = "on";
    process.env.BOT_API_KEY = LLAVE_BOT;
    resetInstanceOrgCache();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetInstanceOrgCache();
  });

  it("/api/bot/* responde 404 aunque la llave sea correcta", () => {
    const req = new Request("http://crm.test/api/bot/context", {
      headers: { "x-api-key": LLAVE_BOT },
    });
    const res = requireBotKey(req);
    expect(res?.status).toBe(404);
  });

  it("resolveInstanceOrg() no elige a nadie (y no toca la base)", async () => {
    await expect(resolveInstanceOrg()).resolves.toBeNull();
  });

  it("el registro público está abierto (sin contar organizaciones)", async () => {
    await expect(isPublicSignupAllowed()).resolves.toBe(true);
  });

  it("sin sesión, la marca y la apariencia son las de por defecto", async () => {
    await expect(getBrandingContext(null)).resolves.toEqual({
      organizationId: null,
      branding: DEFAULT_BRANDING,
    });
    await expect(aparienciaDelNegocio(null)).resolves.toBeNull();
  });
});
