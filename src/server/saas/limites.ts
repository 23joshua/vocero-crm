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

export const NOMBRE_RECURSO: Record<Recurso, string> = {
  mensajesMes: "mensajes enviados este mes",
  usuarios: "usuarios",
  iaMes: "pedidos de IA este mes",
  laboratorioMes: "corridas del Laboratorio este mes",
};

/**
 * Planes con los que arranca un despliegue nuevo. Valores PROVISIONALES: el
 * super-administrador los cambia en /admin sin deploy.
 */
export const PLANES_INICIALES: ReadonlyArray<
  { id: string; nombre: string; porDefecto: boolean; orden: number } & Limites
> = [
  { id: "plan_prueba", nombre: "Prueba", porDefecto: true, orden: 1, mensajesMes: 500, usuarios: 2, iaMes: 1000, laboratorioMes: 5 },
  { id: "plan_basico", nombre: "Básico", porDefecto: false, orden: 2, mensajesMes: 3000, usuarios: 5, iaMes: 6000, laboratorioMes: 20 },
  { id: "plan_pro", nombre: "Pro", porDefecto: false, orden: 3, mensajesMes: 15000, usuarios: 15, iaMes: 30000, laboratorioMes: 100 },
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
  return `Tu plan llegó a su límite de ${NOMBRE_RECURSO[recurso]}${
    tope === null ? "" : ` (${tope})`
  }. Cambia de plan para seguir.`;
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
  return `Tu plan llegó a su límite de ${lista}. El agente dejó de contestar: las conversaciones quedan para tu equipo.`;
}
