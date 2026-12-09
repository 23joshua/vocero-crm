/**
 * saas-07 — E2E de aislamiento entre negocios (B6).
 *
 * Con la app real (SAAS=on, mocks) y una base local VACÍA:
 *
 *  1. Dos negocios (A y B) se dan de alta y cargan la demo.
 *  2. Cargar la demo en B NO borra los contactos demo de A (bug corregido:
 *     la limpieza buscaba solo por teléfono, en todas las organizaciones).
 *  3. Las listas de B no traen nada de A.
 *  4. B no puede leer, cambiar ni borrar nada de A por id (404/403, nunca 2xx)
 *     y los datos de A quedan intactos.
 *
 * Uso: node --env-file=<env> scripts/e2e-saas-isolamento.mjs
 */
import assert from "node:assert/strict";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const database = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(database.hostname), "Este guion solo usa una base local");
const PASS = "password-e2e-123";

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
    const texto = await res.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {}
    return { res, json, texto };
  };
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

async function negocio(nombre, email) {
  const api = sesion();
  const alta = await api("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: nombre, email, password: PASS }),
  });
  ok(`${nombre}: alta`, alta.res.ok, `status ${alta.res.status}`);
  const [org] = await sql`
    select o.id from organization o join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id where u.email = ${email}`;
  return { api, orgId: org?.id, nombre };
}

async function idsDe(orgId) {
  const uno = async (q) => (await q)[0]?.id ?? null;
  return {
    conversacion: await uno(sql`select id from conversation where organization_id = ${orgId} order by created_at limit 1`),
    contacto: await uno(sql`select id from contact where organization_id = ${orgId} order by created_at limit 1`),
    lead: await uno(sql`select id from lead where organization_id = ${orgId} limit 1`),
    etapa: await uno(sql`select id from pipeline_stage where organization_id = ${orgId} limit 1`),
    kb: await uno(sql`select id from kb_entry where organization_id = ${orgId} limit 1`),
  };
}

const cuenta = async (orgId) => {
  const [r] = await sql`select
    (select count(*)::int from contact where organization_id = ${orgId}) as contactos,
    (select count(*)::int from conversation where organization_id = ${orgId}) as conversaciones,
    (select count(*)::int from message where organization_id = ${orgId}) as mensajes,
    (select count(*)::int from kb_entry where organization_id = ${orgId}) as kb,
    (select count(*)::int from lead where organization_id = ${orgId}) as leads`;
  return r;
};

try {
  const [{ n }] = await sql`select count(*)::int as n from organization`;
  assert.equal(n, 0, "La base tiene que estar vacía");

  console.log("1. Dos negocios cargan la demo");
  const A = await negocio("Negocio A", "iso-a@saas.test");
  const B = await negocio("Negocio B", "iso-b@saas.test");
  ok("organizaciones distintas", A.orgId && B.orgId && A.orgId !== B.orgId);
  const demoA = await A.api("/api/seed/demo", { method: "POST" });
  ok("A carga la demo", demoA.res.ok, demoA.texto.slice(0, 200));
  const antesA = await cuenta(A.orgId);
  ok("A tiene contactos y conversaciones demo", antesA.contactos > 0 && antesA.conversaciones > 0, JSON.stringify(antesA));

  console.log("2. La demo de B no toca la de A");
  const demoB = await B.api("/api/seed/demo", { method: "POST" });
  ok("B carga la demo", demoB.res.ok, demoB.texto.slice(0, 200));
  const trasB = await cuenta(A.orgId);
  ok("A conserva sus contactos, conversaciones y mensajes", JSON.stringify(trasB) === JSON.stringify(antesA),
    `antes ${JSON.stringify(antesA)} después ${JSON.stringify(trasB)}`);

  const a = await idsDe(A.orgId);
  ok("ids de A obtenidos", Object.values(a).every(Boolean), JSON.stringify(a));

  console.log("3. Las listas de B no traen nada de A");
  for (const ruta of ["/api/conversations", "/api/contacts", "/api/kb", "/api/pipeline/stages"]) {
    const r = await B.api(ruta);
    const fuga = Object.values(a).filter((id) => id && r.texto.includes(id));
    ok(`${ruta}: sin ids de A`, r.res.status < 500 && fuga.length === 0, `status ${r.res.status} fuga ${fuga}`);
  }

  console.log("4. B no alcanza nada de A por id");
  const intentos = [
    ["GET", `/api/conversations/${a.conversacion}`],
    ["PATCH", `/api/conversations/${a.conversacion}`, { aiEnabled: false }],
    ["GET", `/api/conversations/${a.conversacion}/messages`],
    ["POST", `/api/conversations/${a.conversacion}/messages`, { text: "hola desde B" }],
    ["GET", `/api/conversations/${a.conversacion}/notes`],
    ["POST", `/api/conversations/${a.conversacion}/notes`, { texto: "nota de B" }],
    ["POST", `/api/conversations/${a.conversacion}/pin`],
    ["GET", `/api/conversations/${a.conversacion}/eventos`],
    ["GET", `/api/contacts/${a.contacto}`],
    ["PATCH", `/api/contacts/${a.contacto}`, { name: "Robado por B" }],
    ["DELETE", `/api/contacts/${a.contacto}`],
    ["POST", `/api/contacts/${a.contacto}/start-conversation`, {}],
    ["PATCH", `/api/pipeline/leads/${a.lead}`, { amountCents: 100 }],
    ["DELETE", `/api/pipeline/leads/${a.lead}`],
    ["PATCH", `/api/pipeline/stages/${a.etapa}`, { name: "de B" }],
    ["DELETE", `/api/pipeline/stages/${a.etapa}`],
    ["PATCH", `/api/kb/${a.kb}`, { answer: "de B" }],
    ["DELETE", `/api/kb/${a.kb}`],
  ];
  for (const [method, ruta, body] of intentos) {
    const r = await B.api(ruta, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const s = r.res.status;
    // Un cuerpo válido: el rechazo tiene que venir del negocio, no de la
    // validación. El envío responde 422 «Conversación no encontrada»
    // (código heredado) en vez de 404: se acepta solo con ese mensaje.
    const rechazoPorNegocio =
      [403, 404, 405].includes(s) || (s === 422 && /no encontrad/i.test(r.texto));
    ok(`${method} ${ruta.replace(/[a-z]+_[A-Za-z0-9_-]+/g, "<de A>")}: ${s}`,
      rechazoPorNegocio && !Object.values(a).some((id) => id && r.texto.includes(id)),
      r.texto.slice(0, 160));
  }

  const finalA = await cuenta(A.orgId);
  ok("los datos de A quedan intactos", JSON.stringify(finalA) === JSON.stringify(antesA),
    `antes ${JSON.stringify(antesA)} después ${JSON.stringify(finalA)}`);
  const [conv] = await sql`select ai_enabled from conversation where id = ${a.conversacion}`;
  const [cont] = await sql`select name from contact where id = ${a.contacto}`;
  ok("la conversación de A sigue con la IA como estaba", conv?.ai_enabled === true, String(conv?.ai_enabled));
  ok("el contacto de A conserva su nombre", cont?.name !== "Robado por B", cont?.name);
  const [leadA] = await sql`select amount_cents from lead where id = ${a.lead}`;
  ok("el lead de A no recibió el monto de B", leadA?.amount_cents !== 100, String(leadA?.amount_cents));
  const [notaB] = await sql`select count(*)::int as n from conversation_note where conversation_id = ${a.conversacion}
    and organization_id = ${B.orgId}`.catch(() => [{ n: 0 }]);
  ok("B no dejó notas en la conversación de A", notaB.n === 0);
} finally {
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
