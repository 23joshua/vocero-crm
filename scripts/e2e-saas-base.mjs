/**
 * Self-test E2E de comportamiento — la base del SaaS (saas-01).
 *
 * Con la app real, `SAAS=on` y una base local VACÍA:
 *  1. Dos altas públicas crean DOS organizaciones, cada una con su dueño, su
 *     pipeline sembrado, su perfil del agente y un slug único (el id).
 *  2. Cada dueño ve solo las etapas de SU organización.
 *  3. Una cuenta de equipo creada por el dueño A entra como miembro de A y no
 *     crea ninguna organización.
 *  4. `/api/bot/*` responde 404 aunque la llave sea la correcta.
 *  5. Camino infeliz: sin sesión, la API protegida responde 401.
 *
 * Uso: node --env-file=<env> scripts/e2e-saas-base.mjs
 * Requiere: app viva con SAAS=on contra la misma DATABASE_URL (local), recién
 * migrada y sin organizaciones.
 */
import assert from "node:assert/strict";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const database = new URL(process.env.DATABASE_URL);
assert(
  ["localhost", "127.0.0.1"].includes(database.hostname),
  "Este guion solo usa una base local"
);
assert(
  ["on", "1", "true", "si", "sí", "yes"].includes((process.env.SAAS ?? "").trim().toLowerCase()),
  "Este guion necesita SAAS=on (el mismo entorno que la app)"
);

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

/** Alta pública por la API de Better Auth; devuelve la cookie de sesión. */
async function alta(nombre, email) {
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ name: nombre, email, password: "password-e2e-123" }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(";")[0])
    .join("; ");
  return { status: res.status, cookie, body: await res.json().catch(() => null) };
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

try {
  const [{ n: antes }] = await sql`select count(*)::int as n from organization`;
  assert.equal(antes, 0, "La base tiene que empezar sin organizaciones");

  console.log("1. Dos altas públicas, dos negocios");
  const a = await alta("Ana", "ana@saas.test");
  const b = await alta("Beto", "beto@saas.test");
  ok("alta A aceptada", a.status === 200, `status ${a.status}`);
  ok("alta B aceptada (el registro sigue abierto)", b.status === 200, `status ${b.status}`);

  const orgs = await sql`
    select o.id, o.slug, m.role, u.email
    from organization o
    join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id
    order by u.email`;
  ok("hay exactamente dos organizaciones", orgs.length === 2, JSON.stringify(orgs));
  const [orgA, orgB] = orgs;
  ok("cada dueño es owner de la suya", orgA?.role === "owner" && orgB?.role === "owner");
  ok("organizaciones distintas", orgA?.id !== orgB?.id);
  ok("slug único = id de la organización", orgA?.slug === orgA?.id && orgB?.slug === orgB?.id);

  for (const org of [orgA, orgB]) {
    const [{ etapas }] = await sql`select count(*)::int as etapas from pipeline_stage where organization_id = ${org.id}`;
    const [{ perfiles }] = await sql`select count(*)::int as perfiles from agent_profile where organization_id = ${org.id}`;
    ok(`${org.email}: pipeline sembrado (5 etapas)`, etapas === 5, `${etapas}`);
    ok(`${org.email}: perfil del agente sembrado`, perfiles === 1, `${perfiles}`);
  }

  console.log("2. Cada dueño ve solo lo suyo");
  for (const [quien, sesion, org] of [["A", a, orgA], ["B", b, orgB]]) {
    const res = await fetch(`${BASE}/api/pipeline/stages`, { headers: { cookie: sesion.cookie } });
    const cuerpo = await res.json().catch(() => null);
    const ids = JSON.stringify(cuerpo);
    const propias = await sql`select id from pipeline_stage where organization_id = ${org.id}`;
    const ajenas = await sql`select id from pipeline_stage where organization_id <> ${org.id}`;
    ok(`dueño ${quien}: 200 en sus etapas`, res.status === 200, `status ${res.status}`);
    ok(`dueño ${quien}: ve sus 5 etapas`, propias.every((r) => ids.includes(r.id)));
    ok(`dueño ${quien}: no ve ninguna ajena`, ajenas.every((r) => !ids.includes(r.id)));
  }

  console.log("3. Cuenta de equipo: miembro de A, sin organización nueva");
  const equipo = await fetch(`${BASE}/api/settings/team`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: a.cookie, origin: BASE },
    body: JSON.stringify({ name: "Carla", email: "carla@saas.test", password: "password-e2e-123" }),
  });
  ok("alta de equipo aceptada", equipo.status === 201, `status ${equipo.status}`);
  const [{ n: despues }] = await sql`select count(*)::int as n from organization`;
  ok("siguen siendo dos organizaciones", despues === 2, `${despues}`);
  const carla = await sql`
    select m.organization_id, m.role from member m join "user" u on u.id = m.user_id
    where u.email = 'carla@saas.test'`;
  ok(
    "Carla es miembro de A y de nadie más",
    carla.length === 1 && carla[0].organization_id === orgA.id && carla[0].role === "member",
    JSON.stringify(carla)
  );

  console.log("4. /api/bot/* no existe en el SaaS");
  const bot = await fetch(`${BASE}/api/bot/context?waIdentity=5215500000000`, {
    headers: { "x-api-key": process.env.BOT_API_KEY ?? "" },
  });
  ok("404 con la llave correcta", bot.status === 404, `status ${bot.status}`);

  console.log("5. Camino infeliz");
  const sinSesion = await fetch(`${BASE}/api/pipeline/stages`);
  ok("sin sesión: 401", sinSesion.status === 401, `status ${sinSesion.status}`);
} finally {
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
