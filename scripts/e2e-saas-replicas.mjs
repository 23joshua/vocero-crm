/**
 * saas-08 — E2E de varias réplicas (B4).
 *
 * Dos `next dev` (R1 y R2) sobre la MISMA base, ambos con MULTI_REPLICA=on y
 * SAAS=on, y el Nea compartido. Base local VACÍA.
 *
 *  1. Un negocio se da de alta (en R1) y enciende el agente.
 *  2. Tiempo real: el navegador escucha en R2 y el mensaje entra por R1 → el
 *     evento llega a R2.
 *  3. Ráfaga repartida: 8 clientes escriben, la mitad por R1 y la mitad por R2
 *     (y el mismo webhook repetido en las dos réplicas) → cada entrante se
 *     guarda UNA vez y cada conversación recibe UNA respuesta del agente:
 *     sin duplicados ni perdidos.
 *  4. Límite de pedidos compartido: los intentos de login fallidos se suman
 *     entre réplicas (10 en total, no 10 por réplica).
 *
 * Uso: R2_URL=http://localhost:3102 node --env-file=<env> scripts/e2e-saas-replicas.mjs
 */
import assert from "node:assert/strict";
import postgres from "postgres";

const R1 = process.env.APP_BASE_URL ?? "http://localhost:3100";
const R2 = process.env.R2_URL ?? "http://localhost:3102";
const database = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(database.hostname), "Este guion solo usa una base local");
const PASS = "password-e2e-123";
const RUN = Date.now().toString(36);
const PN = `PN-REP-${RUN}`;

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

let cookie = "";
async function api(base, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    // Detrás de un balanceador hay UN dominio (APP_BASE_URL): el origen es ese.
    headers: { "content-type": "application/json", origin: R1, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
  });
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length && !opts.sinCookie) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  const texto = await res.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { res, json, texto };
}

const entrante = (base, from, texto, wamid) =>
  fetch(`${base}/api/dev/wa-mock/inbound`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumberId: PN, from, name: `Cliente ${from.slice(-2)}`, text: texto, waMessageId: wamid }),
  });

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

try {
  const [{ n }] = await sql`select count(*)::int as n from organization`;
  assert.equal(n, 0, "La base tiene que estar vacía");
  for (const base of [R1, R2]) {
    const h = await fetch(`${base}/api/health`).catch(() => null);
    assert(h?.ok, `${base} no responde`);
  }

  console.log("1. Un negocio con el agente encendido");
  const alta = await api(R1, "/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: "Negocio Réplicas", email: "rep@saas.test", password: PASS }),
  });
  ok("alta (en R1)", alta.res.ok, `status ${alta.res.status}`);
  const conn = await api(R1, "/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: `WABA-${PN}`, phoneNumberId: PN, token: `tok-${PN}` }),
  });
  ok("WhatsApp conectado", conn.res.ok, conn.texto.slice(0, 160));
  const on = await hasta(async () => {
    const r = await api(R1, "/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    return r.res.ok ? r : null;
  }, 60000, 1000);
  ok("agente encendido", Boolean(on));
  const [org] = await sql`select o.id from organization o join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id where u.email = 'rep@saas.test'`;

  console.log("2. Tiempo real: escucho en R2, el mensaje entra por R1");
  const ctrl = new AbortController();
  const sse = await fetch(`${R2}/api/events`, { headers: { cookie, accept: "text/event-stream" }, signal: ctrl.signal });
  ok("SSE abierto en R2", sse.ok, `status ${sse.status}`);
  let recibido = "";
  const lector = (async () => {
    const dec = new TextDecoder();
    try {
      for await (const trozo of sse.body) recibido += dec.decode(trozo, { stream: true });
    } catch {}
  })();
  await sleep(1500); // que R2 empiece a escuchar (LISTEN)
  const marca = `tiempo-real-${RUN}`;
  const e1 = await entrante(R1, "5215500000099", marca, `wamid.rep.${RUN}.sse`);
  ok("entrante aceptado por R1", e1.ok, `status ${e1.status}`);
  const llego = await hasta(async () => (recibido.includes(marca) ? true : null), 15000, 300);
  ok("el evento message.new llegó a R2", Boolean(llego), recibido.slice(-300));
  ctrl.abort();
  await lector;

  console.log("3. Ráfaga repartida entre R1 y R2");
  const clientes = Array.from({ length: 8 }, (_, i) => `525500000${String(i).padStart(3, "0")}`);
  await Promise.all(
    clientes.map((from, i) => {
      const wamid = `wamid.rep.${RUN}.${i}`;
      const base = i % 2 ? R2 : R1;
      const otra = i % 2 ? R1 : R2;
      // El mismo webhook llega a LAS DOS réplicas (Meta reintenta): se guarda una vez.
      return Promise.all([entrante(base, from, `hola ${i} ${RUN}`, wamid), entrante(otra, from, `hola ${i} ${RUN}`, wamid)]);
    })
  );
  const entrantes = await hasta(async () => {
    const [r] = await sql`select count(*)::int as n, count(distinct wa_message_id)::int as distintos
      from message where organization_id = ${org.id} and direction = 'in' and wa_message_id like ${`wamid.rep.${RUN}.%`}
      and wa_message_id <> ${`wamid.rep.${RUN}.sse`}`;
    return r.n >= 8 ? r : null;
  }, 30000);
  ok("los 8 entrantes guardados, una vez cada uno (sin perdidos ni duplicados)",
    entrantes?.n === 8 && entrantes?.distintos === 8, JSON.stringify(entrantes));

  const respuestas = await hasta(async () => {
    const filas = await sql`select ct.phone, count(*)::int as n from message m
      join conversation c on c.id = m.conversation_id join contact ct on ct.id = c.contact_id
      where m.organization_id = ${org.id} and m.direction = 'out' and ct.phone = any(${clientes})
      group by ct.phone`;
    return filas.length === 8 ? filas : null;
  }, 150000, 2000);
  ok("las 8 conversaciones recibieron respuesta del agente", respuestas?.length === 8, JSON.stringify(respuestas));
  await sleep(8000); // tiempo para que un despacho duplicado se notara
  const finales = await sql`select ct.phone, count(*)::int as n from message m
    join conversation c on c.id = m.conversation_id join contact ct on ct.id = c.contact_id
    where m.organization_id = ${org.id} and m.direction = 'out' and ct.phone = any(${clientes})
    group by ct.phone`;
  const dobles = finales.filter((f) => f.n !== 1);
  ok("UNA sola respuesta por conversación (el despacho no se duplicó entre réplicas)",
    finales.length === 8 && dobles.length === 0, JSON.stringify(dobles));

  console.log("4. Límite de login compartido entre réplicas");
  const intentos = [];
  for (let i = 0; i < 14; i++) {
    const base = i % 2 ? R2 : R1;
    const r = await api(base, "/api/auth/sign-in/email", {
      method: "POST",
      sinCookie: true,
      body: JSON.stringify({ email: "rep@saas.test", password: `mala-${i}` }),
    });
    intentos.push(r.res.status);
  }
  const primero429 = intentos.indexOf(429);
  ok("el 11.º intento (sumando R1 y R2) ya es 429", primero429 === 10, intentos.join(","));
} finally {
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
