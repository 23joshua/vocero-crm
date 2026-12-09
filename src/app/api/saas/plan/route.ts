import { withAuth } from "@/lib/api";
import { saasEnabled } from "@/server/saas/flag";
import { estadoDelPlan, listarPlanes } from "@/server/saas/planes";
import { dodoActivo } from "@/server/billing/flag";
import { ofertaDeCheckout } from "@/server/billing/checkout";
import { suscripcionDe } from "@/server/billing/suscripcion";

export const dynamic = "force-dynamic";

/**
 * saas-03 — El plan del negocio y su uso del mes. Sin SAAS, 404.
 * saas-05 — Más: los planes que se ofrecen (activos) con su precio en USD
 * («por definir» = null) y si se pueden comprar en cada ciclo, la suscripción
 * de Dodo (estado y fin del periodo), si hay pagos y si esta persona puede
 * comprar (solo el owner). Los IDs de producto de Dodo no salen al cliente.
 */
export const GET = withAuth(async (session) => {
  if (!saasEnabled()) return new Response(null, { status: 404 });
  const [estado, planes, suscripcion] = await Promise.all([
    estadoDelPlan(session.organizationId),
    listarPlanes(),
    suscripcionDe(session.organizationId),
  ]);
  const pagos = dodoActivo();
  return Response.json({
    ...estado,
    plan: publico(estado.plan),
    planes: planes
      .filter((p) => p.activo || p.id === estado.plan.id)
      .map((p) => ({
        ...publico(p),
        comprable: {
          mensal: pagos && ofertaDeCheckout(p, "mensal").ok,
          anual: pagos && ofertaDeCheckout(p, "anual").ok,
        },
      })),
    suscripcion,
    pagos,
    puedeAssinar: pagos && session.role === "owner",
  });
});

function publico<T extends { dodoProdutoMensal: string | null; dodoProdutoAnual: string | null }>(p: T) {
  const { dodoProdutoMensal: _m, dodoProdutoAnual: _a, ...resto } = p;
  return resto;
}
