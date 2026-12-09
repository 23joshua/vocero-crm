import { dodoActivo } from "@/server/billing/flag";
import { recibirWebhookDodo } from "@/server/billing/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * saas-05 — Webhook de Dodo Payments (Standard Webhooks). Público: lo que lo
 * protege es la firma (`src/server/billing/firma.ts`). Sin el conector
 * activo, 404. La lógica vive en `src/server/billing/webhook.ts`.
 */
export async function POST(req: Request) {
  if (!dodoActivo()) return new Response(null, { status: 404 });
  const cuerpo = await req.text();
  try {
    const r = await recibirWebhookDodo(cuerpo, req.headers);
    return Response.json(r.body, { status: r.status });
  } catch (e) {
    // Sin poder ni reclamarlo: 500 y Dodo lo reenvía.
    console.error("[dodo] webhook sin procesar:", e instanceof Error ? e.message : e);
    return Response.json({ error: "no_procesado" }, { status: 500 });
  }
}
