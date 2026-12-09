/**
 * Self-test E2E de comportamiento — saas-05: cobro de los planes con Dodo
 * Payments (conector opcional), contra el mock de Dodo.
 *
 * Con la app real (SAAS=on, mocks encendidos, DODO_BASE_URL → dodo-mock) y una
 * base local VACÍA:
 *
 *  1. Un super-administrador y un negocio se dan de alta. El negocio está en
 *     el plan Teste; los planes salen «Preço por definir» y el checkout de un
 *     plan sin precio se rechaza (422).
 *  2. El admin pone precio en USD y productos Dodo al Essencial. Un precio
 *     con 3 decimales se rechaza; un producto con otro precio en Dodo, 409;
 *     una persona del equipo (no owner) no puede assinar (403).
 *  3. En el navegador, el dueño ve el precio, pulsa «Assinar», paga en el
 *     mock y vuelve a Ajustes → Plano: el pagamento se confirma por el
 *     webhook y el plan pasa a Essencial («renova em …»).
 *  4. Un webhook repetido (mismo webhook-id) se ignora.
 *  5. La assinatura se cancela: el negocio vuelve al Teste.
 *  6. Una firma adulterada o fuera de tiempo se rechaza (401) y no cambia nada.
 *  7. El panel lista el negocio con el estado de su assinatura.
 *
 * Uso: node --env-file=<env> scripts/e2e-saas-pagamentos.mjs
 * Requiere: SAAS=on, SAAS_ADMINS con admin@saas.test, WA_MOCK_ENABLED=true,
 * DODO_API_KEY, DODO_WEBHOOK_SECRET y DODO_BASE_URL=<APP_BASE_URL>/api/dev/dodo-mock.
 */
import assert from "node:assert/strict";
import postgres from "postgres";
import { chromium } from "playwright";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const ADMIN = "admin@saas.test";
const DUENO = "dono@saas.test";
const PASS = "password-e2e-123";
const MOCK = `${BASE}/api/dev/dodo-mock`;

const database = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1"].includes(database.hostname), "Este guion solo usa una base local");
assert((process.env.SAAS_ADMINS ?? "").toLowerCase().includes(ADMIN), `SAAS_ADMINS tiene que incluir ${ADMIN}`);
assert(
  (process.env.DODO_BASE_URL ?? "").includes("/api/dev/dodo-mock"),
  "DODO_BASE_URL tiene que apuntar al mock: este guion nunca habla con la Dodo real"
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 30000, paso = 500) {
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
    const res = await fetch(path.startsWith("http") ? path : `${BASE}${path}`, {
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

const mock = async (ruta, body) => {
  const res = await fetch(`${MOCK}/${ruta}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
let browser = null;

try {
  const [{ n }] = await sql`select count(*)::int as n from organization`;
  assert.equal(n, 0, "La base tiene que empezar sin organizaciones");
  ok("el mock de Dodo responde", (await mock("_reset", {})).status === 200);

  console.log("1. Admin y negocio en el plan Teste");
  const admin = sesion();
  ok("alta del admin", (await admin("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: "Owens Admin", email: ADMIN, password: PASS }),
  })).res.ok);
  const neg = sesion();
  ok("alta del negocio", (await neg("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ name: "Loja Pagamentos", email: DUENO, password: PASS }),
  })).res.ok);
  const [{ id: orgId }] = await sql`
    select o.id from organization o join member m on m.organization_id = o.id
    join "user" u on u.id = m.user_id where u.email = ${DUENO}`;

  const p0 = await neg("/api/saas/plan");
  ok("plano por defeito: Teste", p0.json?.plan?.id === "plan_teste", p0.texto.slice(0, 200));
  ok("pagamentos activos e o dono pode assinar", p0.json?.pagos === true && p0.json?.puedeAssinar === true);
  const ess0 = p0.json?.planes?.find((p) => p.id === "plan_essencial");
  ok("Essencial sem preço (por definir) e não comprável",
    ess0?.precoMensalUsd === null && ess0?.comprable?.mensal === false, JSON.stringify(ess0));
  ok("os IDs de produto Dodo não saem para o cliente", !p0.texto.includes("dodoProduto"));
  const sinPrecio = await neg("/api/saas/checkout", {
    method: "POST",
    body: JSON.stringify({ planId: "plan_essencial", ciclo: "mensal" }),
  });
  ok("checkout de um plano sem preço: 422 sin_precio",
    sinPrecio.res.status === 422 && sinPrecio.json?.error?.code === "sin_precio", sinPrecio.texto.slice(0, 200));
  const teste = await neg("/api/saas/checkout", {
    method: "POST",
    body: JSON.stringify({ planId: "plan_teste", ciclo: "mensal" }),
  });
  ok("o plano Teste (por defeito) não se assina: 422", teste.res.status === 422);
  ok("ciclo inválido: 422", (await neg("/api/saas/checkout", {
    method: "POST",
    body: JSON.stringify({ planId: "plan_essencial", ciclo: "semanal" }),
  })).res.status === 422);

  console.log("2. O admin define preços e produtos do Essencial");
  const mal = await admin("/api/admin/planes/plan_essencial", {
    method: "PUT",
    body: JSON.stringify({ precoMensalUsd: 29.999 }),
  });
  ok("preço com 3 decimais: 422", mal.res.status === 422, mal.texto.slice(0, 200));
  const precios = await admin("/api/admin/planes/plan_essencial", {
    method: "PUT",
    body: JSON.stringify({
      precoMensalUsd: 29,
      precoAnualUsd: 290,
      dodoProdutoMensal: "pdt_ess_mensal",
      dodoProdutoAnual: "pdt_ess_anual",
    }),
  });
  ok("preços e produtos guardados",
    precios.res.ok && precios.json?.plan?.precoMensalUsd === 29 && precios.json?.plan?.dodoProdutoAnual === "pdt_ess_anual",
    precios.texto.slice(0, 200));
  await mock("_productos", { product_id: "pdt_ess_mensal", price_usd: 29 });
  // O produto anual na Dodo com OUTRO preço: o checkout tem de recusar.
  await mock("_productos", { product_id: "pdt_ess_anual", price_usd: 300 });
  const desinc = await neg("/api/saas/checkout", {
    method: "POST",
    body: JSON.stringify({ planId: "plan_essencial", ciclo: "anual" }),
  });
  ok("preço diferente na Dodo: 409 precio_desincronizado",
    desinc.res.status === 409 && desinc.json?.error?.code === "precio_desincronizado", desinc.texto.slice(0, 200));

  const equipoEmail = "equipa@saas.test";
  const alta = await neg("/api/settings/team", {
    method: "POST",
    body: JSON.stringify({ name: "Equipa", email: equipoEmail, password: "temporal-123" }),
  });
  ok("conta de equipa criada", alta.res.status === 201, alta.texto.slice(0, 200));
  const equipo = sesion();
  await equipo("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: equipoEmail, password: "temporal-123" }) });
  const pe = await equipo("/api/saas/plan");
  ok("a equipa vê o plano mas não pode assinar", pe.res.ok && pe.json?.puedeAssinar === false);
  const ce = await equipo("/api/saas/checkout", {
    method: "POST",
    body: JSON.stringify({ planId: "plan_essencial", ciclo: "mensal" }),
  });
  ok("checkout de quem não é dono: 403", ce.res.status === 403, ce.texto.slice(0, 200));

  console.log("3. No navegador: Assinar → pagar no mock → voltar → confirmado");
  browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const login = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, {
    headers: { origin: BASE },
    data: { email: DUENO, password: PASS },
  });
  ok("login do dono no navegador", login.ok(), String(login.status()));
  const page = await ctx.newPage();
  await page.goto(`${BASE}/settings/plan`, { waitUntil: "load" });
  const oferta = page.locator('[data-oferta="plan_essencial"]');
  await oferta.waitFor({ timeout: 60000 });
  ok("o Essencial mostra o preço em USD por mês", /29,00\s*US\$\s*\/\s*mês/.test(await oferta.innerText()), await oferta.innerText());
  ok("o Crescimento mostra «Preço por definir»",
    (await page.locator('[data-oferta="plan_crescimento"]').innerText()).includes("Preço por definir"));
  ok("o Teste mostra «Plano actual»", (await page.locator('[data-oferta="plan_teste"]').innerText()).includes("Plano actual"));
  const boton = page.locator('[data-assinar="plan_essencial"]');
  ok("botão «Assinar» visível para o dono", (await boton.innerText()).trim() === "Assinar");
  ok("sem botão para um plano por definir", (await page.locator('[data-assinar="plan_crescimento"]').count()) === 0);
  await boton.click();
  await page.waitForURL(/\/settings\/plan/, { timeout: 60000 });
  const banner = page.locator("[data-pagamento]");
  await banner.waitFor({ timeout: 30000 });
  const confirmado = await hasta(async () => (await banner.getAttribute("data-pagamento")) === "confirmado", 30000);
  ok("«Pagamento em confirmação» passa a confirmado quando chega o webhook", Boolean(confirmado),
    await banner.innerText().catch(() => ""));
  ok("o título mostra o plano Essencial",
    (await page.locator("[data-plan-nombre]").innerText()).trim() === "Essencial");
  const linea = page.locator("[data-suscripcion]");
  ok("«Plano Essencial · renova em …»", /Plano Essencial · renova em \d+/.test(await linea.innerText().catch(() => "")),
    await linea.innerText().catch(() => ""));

  const estadoMock = (await mock("_state")).json;
  const ck = estadoMock?.checkouts?.at(-1);
  ok("o checkout levou organization_id, plan_id e ciclo na metadata",
    ck?.metadata?.organization_id === orgId && ck?.metadata?.plan_id === "plan_essencial" && ck?.metadata?.ciclo === "mensal",
    JSON.stringify(ck?.metadata));
  ok("o return_url é Ajustes → Plano com ?checkout=ok", ck?.return_url === `${BASE}/settings/plan?checkout=ok`);
  const subId = estadoMock?.suscripciones?.at(-1)?.id;
  const p1 = await neg("/api/saas/plan");
  ok("API: plano Essencial com assinatura activa e vigente",
    p1.json?.plan?.id === "plan_essencial" && p1.json?.suscripcion?.estado === "active" && p1.json?.suscripcion?.vigente === true,
    JSON.stringify(p1.json?.suscripcion));
  const dias = (new Date(p1.json?.suscripcion?.periodoFin) - Date.now()) / 86400000;
  ok("o período termina daqui a ~1 mês", dias > 26 && dias < 32, String(dias));
  ok("os limites passam a ser os do Essencial", p1.json?.plan?.mensajesMes === 3000);
  ok("no navegador, o Essencial passa a «Plano actual»",
    (await page.locator('[data-oferta="plan_essencial"]').innerText()).includes("Plano actual"));

  console.log("4. Webhook repetido");
  const WID = `msg_dup_${Date.now()}`;
  const r1 = await mock("evento", { type: "subscription.renewed", subscription_id: subId, webhook_id: WID });
  ok("renovação aceite (activar)", r1.json?.status === 200 && r1.json?.body?.accion === "activar", JSON.stringify(r1.json));
  const r2 = await mock("evento", { type: "subscription.renewed", subscription_id: subId, webhook_id: WID });
  ok("o mesmo webhook-id: 200 duplicado", r2.json?.status === 200 && r2.json?.body?.duplicado === true, JSON.stringify(r2.json));
  const [fila] = await sql`select estado, intentos from billing_webhook_evento where webhook_id = ${WID}`;
  ok("processado uma só vez", fila?.estado === "procesado" && fila?.intentos === 1, JSON.stringify(fila));
  ok("continua no Essencial", (await neg("/api/saas/plan")).json?.plan?.id === "plan_essencial");

  console.log("5. Assinatura cancelada");
  const rc = await mock("evento", { type: "subscription.cancelled", subscription_id: subId });
  ok("cancelamento aceite (restringir)", rc.json?.status === 200 && rc.json?.body?.accion === "restringir", JSON.stringify(rc.json));
  const p2 = await neg("/api/saas/plan");
  ok("volta ao plano Teste", p2.json?.plan?.id === "plan_teste", p2.texto.slice(0, 200));
  ok("a assinatura aparece cancelada e já não sustenta o plano",
    p2.json?.suscripcion?.estado === "cancelled" && p2.json?.suscripcion?.vigente === false, JSON.stringify(p2.json?.suscripcion));
  const rc2 = await mock("evento", { type: "subscription.expired", subscription_id: subId });
  ok("um evento posterior da assinatura velha não muda nada",
    rc2.json?.body?.accion === "restringir_sin_efecto" && (await neg("/api/saas/plan")).json?.plan?.id === "plan_teste",
    JSON.stringify(rc2.json));

  console.log("6. Firma adulterada e fora de tempo");
  const ra = await mock("evento", { type: "subscription.active", subscription_id: subId, adulterada: true });
  ok("assinatura adulterada: 401", ra.json?.status === 401, JSON.stringify(ra.json));
  const rt = await mock("evento", { type: "subscription.active", subscription_id: subId, desfase_s: 600 });
  ok("fora da tolerância de 300 s: 401", rt.json?.status === 401, JSON.stringify(rt.json));
  ok("o plano não mudou (Teste)", (await neg("/api/saas/plan")).json?.plan?.id === "plan_teste");
  const sinCab = await fetch(`${BASE}/api/webhooks/dodo`, { method: "POST", body: "{}" });
  ok("sem cabeçalhos: 400", sinCab.status === 400);

  console.log("7. Painel");
  const lista = await admin("/api/admin/negocios");
  const n7 = lista.json?.negocios?.find((x) => x.id === orgId);
  ok("o painel mostra o plano, o estado da assinatura e o uso",
    n7?.plan?.id === "plan_teste" && n7?.suscripcion?.estado === "expired" && typeof n7?.uso?.mensajesMes === "number",
    JSON.stringify({ plan: n7?.plan?.id, sus: n7?.suscripcion }));
  ok("o negócio não vê o painel (404)", (await neg("/api/admin/negocios")).res.status === 404);
} finally {
  await browser?.close().catch(() => {});
  await sql.end();
}

console.log(`\n${checks - fallos}/${checks} comprobaciones`);
process.exit(fallos ? 1 : 0);
