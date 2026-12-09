import { z } from "zod";
import { eq } from "drizzle-orm";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { dodoActivo } from "@/server/billing/flag";
import { iniciarCheckout } from "@/server/billing/checkout";
import { CICLOS } from "@/server/billing/eventos";
import { listarPlanes } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

const cuerpo = z.object({
  planId: z.string().trim().min(1).max(64),
  ciclo: z.enum(CICLOS),
});

/**
 * saas-05 — Crea la sesión de checkout de Dodo para un plan pagado y devuelve
 * el URL al que el navegador redirige. Solo el dueño del negocio (owner).
 * Sin el conector activo (SAAS + DODO_API_KEY + DODO_WEBHOOK_SECRET), 404.
 */
export const POST = withAuth(async (session, req: Request) => {
  if (!dodoActivo()) return new Response(null, { status: 404 });
  if (session.role !== "owner") {
    return apiError(403, "solo_dueno", "Só o dono do negócio pode assinar um plano.");
  }
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;

  const plan = (await listarPlanes()).find((p) => p.id === body.data.planId);
  if (!plan) return apiError(404, "not_found", "Esse plano não existe.");

  const [usuario] = await getDb()
    .select({ email: schema.user.email, name: schema.user.name })
    .from(schema.user)
    .where(eq(schema.user.id, session.userId))
    .limit(1);

  const r = await iniciarCheckout({
    organizationId: session.organizationId,
    plan,
    ciclo: body.data.ciclo,
    cliente: usuario ? { email: usuario.email, name: usuario.name || undefined } : undefined,
  });
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return Response.json({ url: r.url });
});
