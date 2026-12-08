import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { comoCerebroDe, requireBotKey, resolveInstanceOrg, resetInstanceOrgCache } from "@/server/bot/auth";
import { credencialDelCerebro } from "@/server/brains/credencial";
import {
  armarContextoCerebro,
  autenticarCerebro,
  credencialValida,
  noDisponible,
} from "@/server/brains/puerta";

/**
 * saas-02 — `/api/brains/*`: el cerebro compartido hablando por UNA
 * organización.
 *
 * Lo que se protege:
 * - Fuera del alcance de un cerebro verificado, nada cambia: `/api/bot/*`
 *   sigue en 404 en el SaaS y `resolveInstanceOrg()` sigue sin elegir a nadie.
 * - Dentro del alcance, los handlers de `/api/bot/*` ven SU organización y
 *   ninguna otra, aunque corran a la vez.
 * - La credencial de una organización no vale para otra.
 * - El contexto lleva el perfil dentro con la forma que lee Nea 2.0.2
 *   (`_perfil_desde_contexto` y `profile_from_payload`).
 */

const SECRETO = "s".repeat(48);

describe("credencialValida", () => {
  it("acepta la de su organización y rechaza la de otra", () => {
    const deA = credencialDelCerebro(SECRETO, "org_a");
    expect(credencialValida(SECRETO, "org_a", deA)).toBe(true);
    expect(credencialValida(SECRETO, "org_b", deA)).toBe(false);
    expect(credencialValida("otro".repeat(12), "org_a", deA)).toBe(false);
    expect(credencialValida(SECRETO, "org_a", "")).toBe(false);
  });
});

describe("armarContextoCerebro", () => {
  const contexto = {
    contact: { id: "ct_1", identity: "5215500000000" },
    conversation: { id: "cv_1", aiEnabled: true },
    lead: null,
    adOrigen: null,
  };
  const perfil = {
    profile: { name: "Nea", tone: "cálido", role: "calificador", tools: ["escalar"] },
    kb: "P: ¿Horario?\nR: 9 a 18",
    resources: [],
    llm: { path: "/api/bot/llm", model: "z-ai/glm" },
  };

  it("conserva el contexto de siempre y mete el perfil dentro", () => {
    const c = armarContextoCerebro(contexto, perfil);
    expect(c.contact).toEqual(contexto.contact);
    expect(c.conversation).toEqual(contexto.conversation);
    expect(c.agent).toEqual(perfil.profile);
    expect(c.knowledge).toEqual([{ kind: "block", content: "P: ¿Horario?\nR: 9 a 18" }]);
  });

  it("la IA se piensa por /api/brains/llm, nunca por /api/bot/llm", () => {
    expect(armarContextoCerebro(contexto, perfil).llm).toEqual({
      path: "/api/brains/llm",
      model: "z-ai/glm",
    });
  });

  it("sin IA configurada, llm es null (Nea se calla y pasa a humano)", () => {
    expect(armarContextoCerebro(contexto, { ...perfil, llm: null }).llm).toBeNull();
    expect(armarContextoCerebro(contexto, null).llm).toBeNull();
  });

  it("conocimiento vacío es una lista vacía, no la frase de renderKb", () => {
    expect(armarContextoCerebro(contexto, { ...perfil, kb: "(knowledge base vacío)" }).knowledge).toEqual([]);
    expect(armarContextoCerebro(contexto, null)).toMatchObject({ agent: {}, knowledge: [] });
  });
});

describe("alcance del cerebro", () => {
  const original = { SAAS: process.env.SAAS, BRAIN_DEPLOYMENT_SECRET: process.env.BRAIN_DEPLOYMENT_SECRET };
  const req = () => new Request("http://crm.test/api/bot/context?conversationId=cv_1");

  beforeEach(() => {
    process.env.SAAS = "on";
    process.env.BRAIN_DEPLOYMENT_SECRET = SECRETO;
    resetInstanceOrgCache();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetInstanceOrgCache();
  });

  it("fuera del alcance: /api/bot/* sigue en 404 y no hay organización", async () => {
    expect(requireBotKey(req())?.status).toBe(404);
    await expect(resolveInstanceOrg()).resolves.toBeNull();
  });

  it("dentro: los handlers ven la organización del alcance", async () => {
    await comoCerebroDe("org_a", async () => {
      expect(requireBotKey(req())).toBeNull();
      await expect(resolveInstanceOrg()).resolves.toBe("org_a");
    });
    // Y al salir, nada queda pegado.
    await expect(resolveInstanceOrg()).resolves.toBeNull();
  });

  it("dos alcances a la vez no se mezclan", async () => {
    const vistos = await Promise.all(
      ["org_a", "org_b", "org_c"].map((org) =>
        comoCerebroDe(org, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return resolveInstanceOrg();
        })
      )
    );
    expect(vistos).toEqual(["org_a", "org_b", "org_c"]);
  });

  it("sin organización no se abre alcance", () => {
    expect(() => comoCerebroDe("", async () => null)).toThrow();
  });

  it("sin credencial ni cabecera: 401 (sin tocar la base)", async () => {
    const r = await autenticarCerebro(req());
    expect(r).toBeInstanceOf(Response);
    expect((r as Response).status).toBe(401);
  });

  it("sin SAAS o sin secreto del despliegue la superficie no existe", async () => {
    delete process.env.BRAIN_DEPLOYMENT_SECRET;
    expect(((await autenticarCerebro(req())) as Response).status).toBe(404);
    process.env.BRAIN_DEPLOYMENT_SECRET = SECRETO;
    delete process.env.SAAS;
    expect(((await autenticarCerebro(req())) as Response).status).toBe(404);
  });

  it("la agenda ausente es un 404 vacío (lo que Nea lee como apagada)", async () => {
    const r = noDisponible();
    expect(r.status).toBe(404);
    expect(await r.text()).toBe("");
  });
});
