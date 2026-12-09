import { conSuperAdmin } from "@/server/saas/admin-http";
import { resumenNegocios } from "@/server/saas/planes";
import { suscripcionesDe } from "@/server/billing/suscripcion";

export const dynamic = "force-dynamic";

/**
 * saas-03 — Todos los negocios con su plan y su uso del mes.
 * saas-05 — Y su suscripción de Dodo (estado y fin del periodo), si tiene.
 */
export const GET = conSuperAdmin(async () => {
  const negocios = await resumenNegocios();
  const suscripciones = await suscripcionesDe(negocios.map((n) => n.id));
  return Response.json({
    negocios: negocios.map((n) => ({ ...n, suscripcion: suscripciones.get(n.id) ?? null })),
  });
});
