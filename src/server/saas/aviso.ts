import { saasEnabled } from "@/server/saas/flag";
import { avisoDePlan } from "@/server/saas/limites";
import { estadoDelPlan } from "@/server/saas/planes";

/**
 * saas-03 — El aviso del plan agotado para la franja de arriba, o null.
 * Sin SAAS no hay planes. Nunca lanza: un fallo al leer el plan no puede
 * tumbar el layout de toda la app.
 */
export async function avisoPlanDe(organizationId: string): Promise<string | null> {
  if (!saasEnabled()) return null;
  try {
    const { plan, uso } = await estadoDelPlan(organizationId);
    return avisoDePlan(plan, uso);
  } catch (e) {
    console.error("[saas] no se pudo leer el plan:", e);
    return null;
  }
}
