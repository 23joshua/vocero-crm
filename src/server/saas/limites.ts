/**
 * saas-03 — Los límites de un plan, en puro (sin base): qué recurso se pasó,
 * qué se puede hacer todavía y qué se le dice al negocio.
 *
 * Al pasarse se para SOLO lo que cuesta (decisión del dueño, 2026-12-08): el
 * agente deja de contestar y la conversación queda para una persona, y no se
 * corre el Laboratorio ni se crean cuentas. Lo que entra sigue entrando y el
 * equipo sigue contestando a mano.
 */

export const RECURSOS = ["mensajesMes", "usuarios", "iaMes", "laboratorioMes"] as const;
export type Recurso = (typeof RECURSOS)[number];

/** `null` = sin límite. */
export type Limites = Record<Recurso, number | null>;
export type Uso = Record<Recurso, number>;

/** Textos para el negocio, en portugués (pedido del dueño, saas-05). */
export const NOMBRE_RECURSO: Record<Recurso, string> = {
  mensajesMes: "mensagens enviadas este mês",
  usuarios: "utilizadores",
  iaMes: "pedidos de IA este mês",
  laboratorioMes: "execuções do Laboratório este mês",
};

/** saas-05 — Precios en USD de un plan; `null` = «por definir». */
export type Precios = { precoMensalUsd: number | null; precoAnualUsd: number | null };

/**
 * Planes con los que arranca un despliegue nuevo: los nombres del producto
 * de la agencia. Límites PROVISIONALES y precios `null` («por definir»): el
 * super-administrador los pone en /admin sin deploy. Los precios NUNCA se
 * inventan aquí.
 */
export const PLANES_INICIALES: ReadonlyArray<
  { id: string; nombre: string; porDefecto: boolean; orden: number } & Limites & Precios
> = [
  { id: "plan_teste", nombre: "Teste", porDefecto: true, orden: 1, mensajesMes: 300, usuarios: 2, iaMes: 600, laboratorioMes: 3, precoMensalUsd: null, precoAnualUsd: null },
  { id: "plan_essencial", nombre: "Essencial", porDefecto: false, orden: 2, mensajesMes: 3000, usuarios: 3, iaMes: 6000, laboratorioMes: 20, precoMensalUsd: null, precoAnualUsd: null },
  { id: "plan_crescimento", nombre: "Crescimento", porDefecto: false, orden: 3, mensajesMes: 10000, usuarios: 8, iaMes: 20000, laboratorioMes: 60, precoMensalUsd: null, precoAnualUsd: null },
  { id: "plan_escala", nombre: "Escala", porDefecto: false, orden: 4, mensajesMes: 30000, usuarios: 20, iaMes: 60000, laboratorioMes: 200, precoMensalUsd: null, precoAnualUsd: null },
];

/** El mes en curso en UTC: 'AAAA-MM'. */
export function periodoDe(fecha: Date): string {
  return fecha.toISOString().slice(0, 7);
}

/** Primer instante del mes de `fecha`, en UTC. */
export function inicioDelPeriodo(fecha: Date): Date {
  return new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), 1));
}

/** ¿Cabe `cuantos` más de ese recurso? */
export function cabe(limites: Limites, uso: Uso, recurso: Recurso, cuantos = 1): boolean {
  const tope = limites[recurso];
  return tope === null || uso[recurso] + cuantos <= tope;
}

/** Los recursos que ya llegaron a su tope (no queda ni uno más). */
export function agotados(limites: Limites, uso: Uso): Recurso[] {
  return RECURSOS.filter((r) => !cabe(limites, uso, r));
}

/**
 * ¿Puede contestar el agente? Necesita poder mandar mensajes Y pensar: si
 * cualquiera de los dos se agotó, el turno se queda para una persona.
 */
export function agentePuedeContestar(limites: Limites, uso: Uso): boolean {
  return cabe(limites, uso, "mensajesMes") && cabe(limites, uso, "iaMes");
}

export function mensajeDeLimite(recurso: Recurso, tope: number | null): string {
  return `O seu plano chegou ao limite de ${NOMBRE_RECURSO[recurso]}${
    tope === null ? "" : ` (${tope})`
  }. Mude de plano para continuar.`;
}

/**
 * El aviso de la franja de arriba, o null. Solo cuando el agente se paró
 * (mensajes o IA del mes): estar en el tope de usuarios o de corridas es
 * normal, y eso se dice al intentar crear la cuenta o correr el Laboratorio.
 */
export function avisoDePlan(limites: Limites, uso: Uso): string | null {
  const fuera = agotados(limites, uso).filter((r) => r === "mensajesMes" || r === "iaMes");
  if (!fuera.length) return null;
  const lista = fuera.map((r) => NOMBRE_RECURSO[r]).join(" y ");
  return `O seu plano chegou ao limite de ${lista}. O agente deixou de responder: as conversas ficam para a sua equipa.`;
}
