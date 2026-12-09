import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mockGuard } from "@/lib/dev-guard";
import { firmarDodo } from "@/server/billing/firma";
import { dodoMockState, resetDodoMock, type SuscripcionMock } from "@/server/dev/dodo-mock-state";

export const dynamic = "force-dynamic";

/**
 * saas-05 — Dodo Payments de mentira para el self-test. Tras `mockGuard()`:
 * 404 incondicional en producción, indistinguible de una ruta inexistente.
 * Se usa con `DODO_BASE_URL=<APP_BASE_URL>/api/dev/dodo-mock`.
 *
 * Imita lo que el CRM usa de Dodo (`POST /checkouts`, `GET /products/{id}`) y
 * además simula lo que en Dodo hace el cliente y la plataforma:
 *
 * - `GET  pagar/{session}` — «pagamento concluído»: crea la suscripción,
 *   dispara `subscription.active` firmado a la app y redirige al return_url.
 * - `POST pagar/{session}` — lo mismo, pero responde JSON (para el arnés).
 * - `POST evento` — dispara un evento firmado de una suscripción
 *   (`{type, subscription_id, webhook_id?, adulterada?}`): renovar, cancelar,
 *   repetir un webhook-id o mandar una firma adulterada.
 * - `POST _productos` (`{product_id, price_usd}`), `GET _state`, `POST _reset`.
 *
 * Los campos de `data` que el CRM no lee (p. ej. `payment_frequency_interval`)
 * son solo del mock; no prueban nada sobre la API real.
 */

type Ctx = { params: Promise<{ path: string[] }> };

function autorizado(req: Request): boolean {
  const llave = process.env.DODO_API_KEY?.trim();
  return Boolean(llave) && req.headers.get("authorization") === `Bearer ${llave}`;
}

const checkoutBody = z.object({
  product_cart: z.array(z.object({ product_id: z.string().min(1), quantity: z.number().int().positive() })).min(1),
  return_url: z.string().url(),
  metadata: z.record(z.string(), z.string()).default({}),
  customer: z.object({ email: z.string(), name: z.string().optional() }).optional(),
});

const eventoBody = z.object({
  type: z.string().min(1),
  subscription_id: z.string().min(1),
  webhook_id: z.string().min(1).optional(),
  adulterada: z.boolean().optional(),
  /** Segundos que se le restan al timestamp (para probar la tolerancia). */
  desfase_s: z.number().int().optional(),
});

const ESTADOS: Record<string, string> = {
  "subscription.active": "active",
  "subscription.renewed": "active",
  "subscription.on_hold": "on_hold",
  "subscription.cancelled": "cancelled",
  "subscription.expired": "expired",
};

function base(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

async function disparar(
  sub: SuscripcionMock,
  tipo: string,
  opciones: { webhookId?: string; adulterada?: boolean; desfaseS?: number } = {}
) {
  const secreto = process.env.DODO_WEBHOOK_SECRET?.trim() ?? "";
  const anual = sub.metadata.ciclo === "anual";
  const fin = new Date();
  if (anual) fin.setUTCFullYear(fin.getUTCFullYear() + 1);
  else fin.setUTCMonth(fin.getUTCMonth() + 1);
  const ahora = new Date();
  const cuerpo = JSON.stringify({
    business_id: "bus_mock",
    type: tipo,
    timestamp: ahora.toISOString(),
    data: {
      subscription_id: sub.id,
      status: ESTADOS[tipo] ?? "active",
      product_id: sub.productoId,
      customer: { customer_id: sub.clienteId, email: sub.email },
      metadata: sub.metadata,
      next_billing_date: fin.toISOString(),
      payment_frequency_interval: anual ? "Year" : "Month",
    },
  });
  const webhookId = opciones.webhookId ?? `msg_mock_${randomUUID()}`;
  const ts = String(Math.floor(ahora.getTime() / 1000) - (opciones.desfaseS ?? 0));
  let firma = firmarDodo(secreto, webhookId, ts, cuerpo);
  if (opciones.adulterada) firma = `v1,${Buffer.from("firma-adulterada-de-prueba").toString("base64")}`;
  const res = await fetch(`${base()}/api/webhooks/dodo`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": webhookId,
      "webhook-timestamp": ts,
      "webhook-signature": firma,
    },
    body: cuerpo,
  });
  const respuesta: unknown = await res.json().catch(() => null);
  return { webhookId, status: res.status, body: respuesta };
}

async function pagar(sessionId: string) {
  const s = dodoMockState();
  const sesion = s.sesiones.get(sessionId);
  if (!sesion) return null;
  if (!sesion.pagada) {
    const id = `sub_mock_${s.siguiente++}`;
    s.suscripciones.set(id, {
      id,
      sessionId,
      productoId: sesion.productoId,
      metadata: sesion.metadata,
      clienteId: `cus_mock_${sesion.metadata.organization_id ?? "x"}`,
      email: sesion.email,
    });
    sesion.pagada = id;
  }
  const sub = s.suscripciones.get(sesion.pagada)!;
  const webhook = await disparar(sub, "subscription.active");
  return { sesion, subscriptionId: sub.id, webhook };
}

export async function POST(req: Request, ctx: Ctx) {
  const denied = mockGuard();
  if (denied) return denied;
  const { path } = await ctx.params;
  const ruta = path.join("/");
  const s = dodoMockState();

  if (ruta === "checkouts") {
    if (!autorizado(req)) return Response.json({ message: "Unauthorized" }, { status: 401 });
    const parsed = checkoutBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ message: parsed.error.message }, { status: 422 });
    const producto = parsed.data.product_cart[0]!.product_id;
    if (!s.productos.has(producto)) return Response.json({ message: "Product not found" }, { status: 404 });
    s.checkouts.push(parsed.data);
    const sessionId = `cks_mock_${s.siguiente++}`;
    s.sesiones.set(sessionId, {
      sessionId,
      productoId: producto,
      returnUrl: parsed.data.return_url,
      metadata: parsed.data.metadata,
      email: parsed.data.customer?.email ?? null,
      pagada: null,
    });
    return Response.json({
      session_id: sessionId,
      checkout_url: `${base()}/api/dev/dodo-mock/pagar/${sessionId}`,
    });
  }

  if (path[0] === "pagar" && path[1]) {
    const r = await pagar(path[1]);
    if (!r) return Response.json({ message: "Session not found" }, { status: 404 });
    return Response.json({ subscriptionId: r.subscriptionId, webhook: r.webhook, returnUrl: r.sesion.returnUrl });
  }

  if (ruta === "evento") {
    const parsed = eventoBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ message: parsed.error.message }, { status: 422 });
    const sub = s.suscripciones.get(parsed.data.subscription_id);
    if (!sub) return Response.json({ message: "Subscription not found" }, { status: 404 });
    const r = await disparar(sub, parsed.data.type, {
      webhookId: parsed.data.webhook_id,
      adulterada: parsed.data.adulterada,
      desfaseS: parsed.data.desfase_s,
    });
    return Response.json(r);
  }

  if (ruta === "_productos") {
    const b = (await req.json().catch(() => null)) as { product_id?: string; price_usd?: number } | null;
    if (!b?.product_id || typeof b.price_usd !== "number") {
      return Response.json({ message: "product_id y price_usd" }, { status: 422 });
    }
    s.productos.set(b.product_id, Math.round(b.price_usd * 100));
    return Response.json({ ok: true });
  }

  if (ruta === "_reset") {
    resetDodoMock();
    return Response.json({ ok: true });
  }

  return new Response(null, { status: 404 });
}

export async function GET(req: Request, ctx: Ctx) {
  const denied = mockGuard();
  if (denied) return denied;
  const { path } = await ctx.params;
  const s = dodoMockState();

  if (path[0] === "products" && path[1]) {
    if (!autorizado(req)) return Response.json({ message: "Unauthorized" }, { status: 401 });
    const centavos = s.productos.get(path[1]);
    if (centavos === undefined) return Response.json({ message: "Product not found" }, { status: 404 });
    return Response.json({
      product_id: path[1],
      is_recurring: true,
      price: { type: "recurring_price", price: centavos, currency: "USD" },
    });
  }

  if (path[0] === "pagar" && path[1]) {
    const r = await pagar(path[1]);
    if (!r) return new Response("Sessão não encontrada", { status: 404 });
    return Response.redirect(r.sesion.returnUrl, 303);
  }

  if (path.join("/") === "_state") {
    return Response.json({
      checkouts: s.checkouts,
      sesiones: [...s.sesiones.values()],
      suscripciones: [...s.suscripciones.values()],
    });
  }

  return new Response(null, { status: 404 });
}
