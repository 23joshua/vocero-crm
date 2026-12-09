/**
 * Self-test E2E de comportamiento — saas-03: planes y límites.
 *
 * Con la app real (SAAS=on, mocks de canal y de IA), un Nea 2.0.2 real en
 * modo multi-organización y una base local VACÍA:
 *
 *  1. Un super-administrador (SAAS_ADMINS) y un negocio se dan de alta. El
 *     negocio entra en el plan por defecto y NO ve el panel (404).
 *  2. La IA la pone la plataforma: el negocio no configura nada (Ajustes → IA
 *     no existe) y el agente contesta igual.
 *  3. El admin baja los límites del plan: 1 mensaje, 1 usuario, 0 corridas.
 *  4. El primer entrante recibe respuesta del agente; se cuentan el mensaje y
 *     el pedido de IA.
 *  5. Plan agotado: el segundo entrante entra pero el agente NO contesta; la
 *     franja lo dice; el equipo sigue contestando a mano; crear una cuenta y
 *     correr el Laboratorio dan 409 con mensaje claro.
 *  6. El admin pasa el negocio a Escala: se crea la cuenta y el agente vuelve a
 *     contestar.
 *
 * Uso: node --env-file=<env> scripts/e2e-saas-planes.mjs
 * Requiere lo mismo que e2e-saas-brains.mjs y SAAS_ADMINS con admin@saas.test.
 */
import assert from "node:assert/strict";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const ADMIN = "admin@saas.test";
const database = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(database.hostname), "Este guion solo usa una base local");
assert(
  (process.env.SAAS_ADMINS ?? "").toLowerCase().includes(ADMIN),
  `SAAS_ADMINS tiene que incluir ${ADMIN}`
);

const RUN = Date.now().toString(36);
const PERSONA = `52155${String(Date.now() % 1_000_000).padStart(6, "0")}02`;
const PN = `PN-P-${RUN}`;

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

function sesion() {
  let cookie = "";
  return async (path, opts = {}) => {
    const res = await fetch(`${BASE}${path}`, {
      redirect: "manual",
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
    let texto = "";
    try {
      texto = await res.clone().text();
      json = JSON.parse(texto);
    } catch {}
    return { res, json, texto };
  };
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });

async function alta(api, nombre, email) {
  const r = await api("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: nombre, email, password: "password-e2e-123" }),
  });
  ok(`${nombre}: alta`, r.res.ok, `status ${r.res.status}`);
}

const entrante = (texto, n) =>
  fetch(`${BASE}/api/dev/wa-mock/inbound`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumberId: PN, from: PERSONA, name: "Persona", text: texto, waMessageId: `wamid.planes.${RUN}.${n}` }),
  });

const respuestasIA = async (orgId) =>
  (await sql`select count(*)::int as n from message where organization_id = ${orgId}
             and direction = 'out' and ai_generated = true`)[0].n;

try {
  const [{ n }] = await sql`select count(*)::int as n from organization`;
  assert.equal(n, 0, "La base tiene que empezar sin organizaciones");

  console.log("1. Admin y negocio");
  const admin = sesion();
  await alta(admin, "Owens Admin", ADMIN);
  const neg = sesion();
  await alta(neg, "Loja C", "c@saas.test");
  const [{ id: orgId }] = await sql`
    select o.id from organization o join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id where u.email = 'c@saas.test'`;

  const plan0 = await neg("/api/saas/plan");
  ok("el negocio entra en el plan por defecto (Teste)", plan0.json?.plan?.id === "plan_teste", plan0.texto.slice(0, 200));
  ok("uso inicial en cero (1 usuario)", plan0.json?.uso?.mensajesMes === 0 && plan0.json?.uso?.usuarios === 1);
  ok("el negocio no ve la API del panel (404)", (await neg("/api/admin/planes")).res.status === 404);
  ok("el negocio no ve la página del panel (404)", (await neg("/admin")).res.status === 404);
  const panel = await admin("/admin");
  ok("el admin ve la página del panel", panel.res.status === 200, `status ${panel.res.status}`);
  const planes = await admin("/api/admin/planes");
  ok("el admin ve los 4 planes iniciales", planes.json?.planes?.length === 4, planes.texto.slice(0, 200));
  ok("…Teste, Essencial, Crescimento y Escala, sin precio (por definir)",
    planes.json?.planes?.map((p) => p.nombre).join(",") === "Teste,Essencial,Crescimento,Escala" &&
      planes.json.planes.every((p) => p.precoMensalUsd === null && p.precoAnualUsd === null));

  console.log("2. La IA la pone la plataforma");
  const iaAntes = await neg("/api/settings/ai");
  ok("Ajustes → IA no existe en el SaaS (404)", iaAntes.res.status === 404, `status ${iaAntes.res.status}`);
  const guia = await neg("/api/onboarding/status");
  const pasos = (guia.json?.guide?.steps ?? []).map((p) => p.key);
  ok("la guía no pide vincular IA ni conectar el agente",
    guia.res.ok && !pasos.includes("ai") && !pasos.includes("brain"), JSON.stringify(pasos));

  const conn = await neg("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: `WABA-${PN}`, phoneNumberId: PN, token: `tok-${PN}` }),
  });
  ok("WhatsApp conectado (wa-mock)", conn.res.ok, conn.texto.slice(0, 200));
  const on = await hasta(async () => {
    const r = await neg("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: true }) });
    return r.res.ok ? r : null;
  }, 60000, 1000);
  ok("agente encendido con el Nea compartido", Boolean(on));

  console.log("3. El admin baja los límites del plan Teste");
  const bajar = await admin("/api/admin/planes/plan_teste", {
    method: "PUT",
    body: JSON.stringify({ mensajesMes: 1, usuarios: 1, laboratorioMes: 0, iaMes: null }),
  });
  ok("límites guardados", bajar.res.ok && bajar.json?.plan?.mensajesMes === 1, bajar.texto.slice(0, 200));
  const invalido = await admin("/api/admin/planes/plan_teste", { method: "PUT", body: JSON.stringify({ usuarios: -1 }) });
  ok("un límite negativo se rechaza (422)", invalido.res.status === 422);

  console.log("4. Dentro del plan, el agente contesta y se cuenta");
  ok("entrante 1 aceptado", (await entrante(`Hola ${RUN}`, 1)).ok);
  const r1 = await hasta(async () => ((await respuestasIA(orgId)) >= 1 ? true : null), 90000);
  ok("el agente contestó el primer entrante", Boolean(r1));
  const plan1 = await hasta(async () => {
    const p = await neg("/api/saas/plan");
    return p.json?.uso?.mensajesMes >= 1 && p.json?.uso?.iaMes >= 1 ? p : null;
  }, 15000);
  ok("se contaron el mensaje y el pedido de IA", Boolean(plan1), JSON.stringify(plan1?.json?.uso));
  ok("el plan figura agotado en mensajes", plan1?.json?.agotados?.includes("mensajesMes"));
  const [medida] = await sql`select tokens_ia::int as tokens, custo_ia_usd_micros::int as micros
    from saas_uso where organization_id = ${orgId}`;
  ok("se midieron los tokens y el costo de la IA de la plataforma (usage del proveedor)",
    medida?.tokens >= 120 && medida?.micros >= 500, JSON.stringify(medida));

  console.log("5. Plan agotado: se para solo lo que cuesta");
  const antes = await respuestasIA(orgId);
  ok("entrante 2 aceptado", (await entrante(`Otra pregunta ${RUN}`, 2)).ok);
  const entro = await hasta(async () => {
    const [f] = await sql`select count(*)::int as n from message where organization_id = ${orgId} and direction = 'in'`;
    return f.n >= 2 ? true : null;
  }, 15000);
  ok("el entrante 2 entró a la bandeja (no se pierde)", Boolean(entro));
  await sleep(12000);
  ok("el agente NO contestó el entrante 2", (await respuestasIA(orgId)) === antes);

  const inbox = await neg("/inbox");
  ok("la franja del plan se ve en la app", inbox.texto.includes("data-aviso-plan"), `status ${inbox.res.status}`);

  const [{ id: convId }] = await sql`select id from conversation where organization_id = ${orgId} limit 1`;
  const manual = await neg(`/api/conversations/${convId}/messages`, {
    method: "POST",
    body: JSON.stringify({ text: "Te atiende una persona" }),
  });
  ok("el equipo sigue contestando a mano", manual.res.ok, `${manual.res.status} ${manual.texto.slice(0, 200)}`);

  const cuenta = await neg("/api/settings/team", {
    method: "POST",
    body: JSON.stringify({ name: "Ana", email: `ana-${RUN}@saas.test`, password: "temporal-123" }),
  });
  ok("crear una cuenta con el tope de usuarios: 409 limite_plano",
    cuenta.res.status === 409 && cuenta.json?.error?.code === "limite_plano", cuenta.texto.slice(0, 200));
  ok("…con mensaje claro", /limite de utilizadores \(1\)/.test(cuenta.json?.error?.message ?? ""), cuenta.json?.error?.message);
  const lab = await neg("/api/lab/runs", { method: "POST" });
  ok("correr el Laboratorio sin corridas: 409 limite_plano",
    lab.res.status === 409 && lab.json?.error?.code === "limite_plano", lab.texto.slice(0, 200));

  const lista = await admin("/api/admin/negocios");
  const fila = lista.json?.negocios?.find((x) => x.id === orgId);
  ok("el panel lista el negocio con su uso y el límite agotado",
    fila?.agotados?.includes("mensajesMes") && fila?.uso?.mensajesMes >= 2, JSON.stringify(fila?.uso));

  console.log("6. Cambio a Escala: todo vuelve");
  const subir = await admin(`/api/admin/negocios/${orgId}`, { method: "PUT", body: JSON.stringify({ planId: "plan_escala" }) });
  ok("el admin pasa el negocio a Escala", subir.res.ok, subir.texto.slice(0, 200));
  ok("un plan que no existe: 422",
    (await admin(`/api/admin/negocios/${orgId}`, { method: "PUT", body: JSON.stringify({ planId: "plan_x" }) })).res.status === 422);
  ok("el negocio ve el plan Escala", (await neg("/api/saas/plan")).json?.plan?.id === "plan_escala");
  const cuenta2 = await neg("/api/settings/team", {
    method: "POST",
    body: JSON.stringify({ name: "Ana", email: `ana-${RUN}@saas.test`, password: "temporal-123" }),
  });
  ok("ya se puede crear la cuenta", cuenta2.res.status === 201, cuenta2.texto.slice(0, 200));
  const inbox2 = await neg("/inbox");
  ok("la franja del plan desaparece", inbox2.res.ok && !inbox2.texto.includes("data-aviso-plan"));
  // La respuesta manual del paso 5 pausó la IA en esa conversación (068): el
  // dueño la vuelve a encender, como en la Bandeja.
  const reanudar = await neg(`/api/conversations/${convId}`, { method: "PATCH", body: JSON.stringify({ reactivate: true }) });
  ok("el dueño reanuda la IA en la conversación", reanudar.res.ok, `${reanudar.res.status} ${reanudar.texto.slice(0, 200)}`);
  const antes3 = await respuestasIA(orgId);
  ok("entrante 3 aceptado", (await entrante(`Y ahora ${RUN}`, 3)).ok);
  const r3 = await hasta(async () => ((await respuestasIA(orgId)) > antes3 ? true : null), 90000);
  ok("el agente vuelve a contestar", Boolean(r3));
} finally {
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
