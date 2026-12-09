import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-04 — En el SaaS, Ajustes → IA no existe: la IA la pone la plataforma
 * y un negocio no tiene llave que guardar, probar ni listar. 404, como las
 * superficies apagadas por bandera.
 */
export function sinAjustesIa<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args) =>
    saasEnabled() ? new Response(null, { status: 404 }) : handler(...args);
}
