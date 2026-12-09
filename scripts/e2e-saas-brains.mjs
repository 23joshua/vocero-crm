/**
 * Self-test E2E de comportamiento — saas-02: el cerebro compartido.
 *
 * UN Nea de verdad (imagen 2.0.2, `VOCERO_MODE=cloud` y `CRM_ORGANIZATION`
 * vacía: multi-organización) atiende a DOS negocios del SaaS por
 * `/api/brains/*`. Con la app real, los mocks de canal y de IA, y una base
 * local VACÍA:
 *
 *  1. Dos negocios se dan de alta, conectan su número (wa-mock) y encienden su
 *     agente (exige el /health del Nea sano).
 *  2. La MISMA persona le escribe a los dos negocios.
 *  3. Cada negocio recibe una respuesta del agente, marcada como IA, que habla
 *     de lo que se le escribió a ESE negocio y no al otro, y sale por SU
 *     número.
 *  4. `/api/bot/*` sigue en 404: lo que contestó entró por `/api/brains/*`.
 *  5. Camino infeliz: la credencial de A no sirve con la cabecera de B, ni
 *     para leer una conversación de B, ni sin cabecera.
 *
 * Uso: node --env-file=<env> scripts/e2e-saas-brains.mjs
 * Requiere: app viva con SAAS=on, BRAIN_DEPLOYMENT_SECRET, WA_MOCK_ENABLED=true,
 * META_GRAPH_BASE_URL → wa-mock, OPENROUTER_BASE_URL → ai-mock (+ token y
 * modelo), BRAIN_DISPATCH_URL y BRAIN_HEALTH_URL del Nea; y el Nea con
 * CRM_BRAIN_SECRET = BRAIN_DEPLOYMENT_SECRET y ALLOWED_WA_IDS vacía.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const SECRETO = process.env.BRAIN_DEPLOYMENT_SECRET ?? "";
const database = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(database.hostname), "Este guion solo usa una base local");
assert(SECRETO.length >= 32, "Falta BRAIN_DEPLOYMENT_SECRET (el mismo que la app y el Nea)");

const RUN = Date.now().toString(36);
const PERSONA = `52155${String(Date.now() % 1_000_000).padStart(6, "0")}01`;

let fallos = 0;
let checks = 0;
const ok = (nombre, cond, extra = "") => {
  checks++;
  if (cond) console.log(`  ✓ ${nombre}`);
  else {
    fallos++;
    console.log(`  ✗ ${nombre}${extra ? ` — ${extra}` : ""}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 60000, paso = 500) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond().catch(() => null);
    if (v) return v;
    if (Date.now() > fin) return null;
    await sleep(paso);
  }
}

/** Un cliente HTTP con su propia sesión: un negocio = un navegador. */
function sesion() {
  let cookie = "";
  return async (path, opts = {}) => {
    const res = await fetch(`${BASE}${path}`, {
      ...opts,
      headers: {
        "content-type": "application/json",
        origin: BASE,
        ...(cookie ? { cookie } : {}),
        ...(opts.headers ?? {}),
      },
    });
    const sc = res.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
    let json = null;
    try {
      json = await res.clone().json();
    } catch {}
    return { res, json };
  };
}

const credencial = (orgId) =>
  createHmac("sha256", SECRETO).update(`vocero:cerebro:v1:${orgId}`).digest("base64url");

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

async function negocio(nombre, email, pn) {
  const api = sesion();
  const alta = await api("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: nombre, email, password: "password-e2e-123" }),
  });
  ok(`${nombre}: alta`, alta.res.ok, `status ${alta.res.status}`);
  const conn = await api("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: `WABA-${pn}`, phoneNumberId: pn, token: `tok-${pn}` }),
  });
  ok(`${nombre}: WhatsApp conectado (wa-mock)`, conn.res.ok, JSON.stringify(conn.json));
  // saas-04 — La IA la pone la plataforma (OPENROUTER_* del despliegue): el
  // negocio no configura nada y Ajustes → IA no existe.
  const ia = await api("/api/settings/ai");
  ok(`${nombre}: Ajustes → IA no existe (la IA es de la plataforma)`, ia.res.status === 404, `status ${ia.res.status}`);
  // Encender exige el /health del cerebro sano: se reintenta mientras arranca.
  const encendido = await hasta(async () => {
    const r = await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    return r.res.ok ? r : null;
  }, 60000, 1000);
  ok(`${nombre}: agente encendido con el Nea compartido`, Boolean(encendido));
  const [org] = await sql`
    select o.id from organization o join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id where u.email = ${email}`;
  return { api, orgId: org?.id, pn, nombre };
}

async function entrante(pn, texto, n) {
  const api = sesion();
  return api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: pn, from: PERSONA, name: "Persona", text: texto, waMessageId: `wamid.saas.${RUN}.${n}` }),
  });
}

async function respuestaIA(orgId) {
  const filas = await sql`
    select m.text, m.conversation_id from message m
    where m.organization_id = ${orgId} and m.direction = 'out' and m.ai_generated = true
    order by m.created_at desc limit 1`;
  return filas[0] ?? null;
}

try {
  const [{ n }] = await sql`select count(*)::int as n from organization`;
  assert.equal(n, 0, "La base tiene que empezar sin organizaciones");

  console.log("1. Dos negocios con el mismo Nea");
  const A = await negocio("Ferretería A", "a@saas.test", `PN-A-${RUN}`);
  const B = await negocio("Panadería B", "b@saas.test", `PN-B-${RUN}`);
  ok("organizaciones distintas", A.orgId && B.orgId && A.orgId !== B.orgId);

  console.log("2. La misma persona le escribe a los dos");
  const tA = `Quiero clavos ${RUN}`;
  const tB = `Quiero pan dulce ${RUN}`;
  ok("entrante a A aceptado", (await entrante(A.pn, tA, 1)).res.ok);
  ok("entrante a B aceptado", (await entrante(B.pn, tB, 2)).res.ok);

  console.log("3. Cada negocio recibe SU respuesta");
  const rA = await hasta(() => respuestaIA(A.orgId), 90000);
  const rB = await hasta(() => respuestaIA(B.orgId), 90000);
  ok("A tiene respuesta del agente (IA)", Boolean(rA), "sin respuesta en 90 s");
  ok("B tiene respuesta del agente (IA)", Boolean(rB), "sin respuesta en 90 s");
  ok("la de A habla de lo que se le escribió a A", rA?.text?.includes("clavos"), rA?.text);
  ok("la de A no menciona lo de B", rA && !rA.text.includes("pan dulce"), rA?.text);
  ok("la de B habla de lo que se le escribió a B", rB?.text?.includes("pan dulce"), rB?.text);
  ok("la de B no menciona lo de A", rB && !rB.text.includes("clavos"), rB?.text);

  const outbox = await (await fetch(`${BASE}/api/dev/wa-mock/outbox`)).json().catch(() => null);
  const enviados = JSON.stringify(outbox ?? "");
  ok("salió por el número de A", enviados.includes(A.pn), "wa-mock sin envío desde A");
  ok("salió por el número de B", enviados.includes(B.pn), "wa-mock sin envío desde B");

  console.log("4. /api/bot/* no existe en el SaaS");
  const bot = await fetch(`${BASE}/api/bot/context?conversationId=${rA?.conversation_id}`, {
    headers: { "x-api-key": process.env.BOT_API_KEY ?? "x".repeat(32) },
  });
  ok("/api/bot/context: 404", bot.status === 404, `status ${bot.status}`);

  console.log("5. Camino infeliz de /api/brains/*");
  const ctx = (orgCabecera, cred, conv) =>
    fetch(`${BASE}/api/brains/context?conversationId=${conv}`, {
      headers: { authorization: `Bearer ${cred}`, ...(orgCabecera ? { "x-vocero-organization": orgCabecera } : {}) },
    });
  const propio = await ctx(A.orgId, credencial(A.orgId), rA?.conversation_id);
  const cuerpo = await propio.json().catch(() => null);
  ok("A con su credencial lee su contexto", propio.status === 200, `status ${propio.status}`);
  ok("el contexto trae el perfil dentro y la IA por /api/brains/llm",
    cuerpo?.agent?.name && cuerpo?.llm?.path === "/api/brains/llm", JSON.stringify(cuerpo?.llm));
  ok("credencial de A con la cabecera de B: 401",
    (await ctx(B.orgId, credencial(A.orgId), rB?.conversation_id)).status === 401);
  ok("credencial de A para una conversación de B: 404",
    (await ctx(A.orgId, credencial(A.orgId), rB?.conversation_id)).status === 404);
  ok("sin cabecera de organización: 401",
    (await ctx(null, credencial(A.orgId), rA?.conversation_id)).status === 401);

  console.log("6. Una sola app de Meta: un número es de UNA empresa (saas-06)");
  const robo = await B.api("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: `WABA-${A.pn}`, phoneNumberId: A.pn, token: `tok-${A.pn}` }),
  });
  ok("B no puede conectar el número de A: 409 numero_en_uso",
    robo.res.status === 409 && robo.json?.error?.code === "numero_en_uso",
    `status ${robo.res.status} ${JSON.stringify(robo.json)}`);
  const [duenoA] = await sql`select organization_id from meta_credentials where phone_number_id = ${A.pn}`;
  ok("el número de A sigue en A", duenoA?.organization_id === A.orgId);
  const [conexionB] = await sql`select phone_number_id from meta_credentials where organization_id = ${B.orgId}`;
  ok("B conserva su propio número", conexionB?.phone_number_id === B.pn);
} finally {
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
