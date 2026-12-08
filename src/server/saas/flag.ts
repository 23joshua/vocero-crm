/**
 * saas-01 — Si esta instalación es el SaaS (varios negocios en una sola
 * instancia) o una instalación normal de un negocio.
 *
 * Mismo patrón que `AGENDA`, `ATRIBUCION` y `API_V1`: el código viaja siempre
 * y lo que decide es una variable de despliegue, apagada por defecto. Apagada,
 * nada cambia: la instancia sigue siendo «una instancia = un negocio».
 *
 * Encendida cambian tres cosas, y solo tres (spec `specs/saas-01-base/`):
 *
 * - El registro público queda abierto y cada alta crea SU organización.
 * - `/api/bot/*` deja de existir (404): esa superficie actúa sobre «la única
 *   organización de la instancia», que en el SaaS no existe. El cerebro
 *   compartido contesta por `/api/brains/*` (saas-02).
 * - El despacho se firma con el secreto del despliegue del cerebro
 *   (`BRAIN_DEPLOYMENT_SECRET`), no con `BOT_API_KEY`.
 *
 * Se lee de `process.env` directo, como `agendaEnabled()`: preguntar en qué
 * modo corre la instancia no puede depender de que TODO el entorno valide.
 */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function parseSaasFlag(raw: string | undefined): boolean {
  return ON_VALUES.has((raw ?? "").trim().toLowerCase());
}

export function saasEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseSaasFlag(env.SAAS);
}
