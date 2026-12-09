import { getEnv } from "@/lib/env";
import type { Plan } from "@/server/saas/planes";
import { DodoError, crearSesionCheckout, leerPrecioProducto } from "@/server/billing/dodo";
import type { Ciclo } from "@/server/billing/eventos";

/**
 * saas-05 — El checkout de un plan pagado. Solo se ofrece un plan activo, con
 * precio Y producto de Dodo en ese ciclo: los precios nunca se inventan, y un
 * plan «por definir» no se puede comprar.
 */

export type Oferta =
  | { ok: true; productoId: string; precioUsd: number }
  | { ok: false; code: "plan_inactivo" | "plan_por_defecto" | "sin_precio" | "sin_producto"; message: string };

/** Puro: ¿se puede comprar este plan en este ciclo? */
export function ofertaDeCheckout(plan: Plan, ciclo: Ciclo): Oferta {
  if (!plan.activo) return { ok: false, code: "plan_inactivo", message: "Este plano não está disponível." };
  if (plan.porDefecto) {
    return { ok: false, code: "plan_por_defecto", message: "O plano por defeito não se assina." };
  }
  const precio = ciclo === "anual" ? plan.precoAnualUsd : plan.precoMensalUsd;
  if (precio === null || !(precio > 0)) {
    return { ok: false, code: "sin_precio", message: "O preço deste plano ainda está por definir." };
  }
  const producto = (ciclo === "anual" ? plan.dodoProdutoAnual : plan.dodoProdutoMensal)?.trim();
  if (!producto) {
    return { ok: false, code: "sin_producto", message: "Este plano ainda não tem produto de pagamento configurado." };
  }
  return { ok: true, productoId: producto, precioUsd: precio };
}

/** Puro: ¿el precio que dice Dodo es el del plan? Uno que no se pudo leer no bloquea. */
export function precioCoincide(
  leido: { importeUsd: number; moneda: string } | null,
  esperadoUsd: number
): boolean {
  if (!leido) return true;
  return leido.moneda === "USD" && Math.abs(leido.importeUsd - esperadoUsd) <= 0.01;
}

export type ResultadoCheckout =
  | { ok: true; url: string }
  | { ok: false; status: number; code: string; message: string };

export async function iniciarCheckout(input: {
  organizationId: string;
  plan: Plan;
  ciclo: Ciclo;
  cliente?: { email: string; name?: string };
}): Promise<ResultadoCheckout> {
  const oferta = ofertaDeCheckout(input.plan, input.ciclo);
  if (!oferta.ok) return { ok: false, status: 422, code: oferta.code, message: oferta.message };

  const leido = await leerPrecioProducto(oferta.productoId);
  if (!leido) {
    console.warn(`[dodo] no se pudo leer el precio del producto del plan ${input.plan.id}; se sigue`);
  } else if (!precioCoincide(leido, oferta.precioUsd)) {
    return {
      ok: false,
      status: 409,
      code: "precio_desincronizado",
      message: "O preço na Dodo não coincide com o do plano. Contacte o suporte.",
    };
  }

  const base = getEnv().APP_BASE_URL.replace(/\/+$/, "");
  try {
    const sesion = await crearSesionCheckout({
      productoId: oferta.productoId,
      returnUrl: `${base}/settings/plan?checkout=ok`,
      metadata: {
        organization_id: input.organizationId,
        plan_id: input.plan.id,
        ciclo: input.ciclo,
        source: "lorho_crm",
      },
      cliente: input.cliente,
    });
    return { ok: true, url: sesion.checkoutUrl };
  } catch (e) {
    // El fallo del conector nunca tumba nada: el negocio sigue en su plan.
    console.error("[dodo] no se pudo crear el checkout:", e instanceof DodoError ? e.message : e);
    return {
      ok: false,
      status: 502,
      code: "pagos_no_disponibles",
      message: "Não foi possível iniciar o pagamento agora. Tente novamente dentro de alguns minutos.",
    };
  }
}
