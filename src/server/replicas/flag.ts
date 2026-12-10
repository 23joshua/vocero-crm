import { parseSaasFlag } from "@/server/saas/flag";

/**
 * saas-08 (B4) — ¿Esta app corre en VARIAS réplicas sobre la misma base?
 *
 * Apagada por defecto: una instancia = un proceso, y todo sigue como siempre
 * (tiempo real y límites de pedidos en memoria). Encendida:
 *
 * - el tiempo real (SSE) viaja entre réplicas por LISTEN/NOTIFY de Postgres
 *   (`src/server/events/bus.ts`), sin colas externas (Constitución II);
 * - los límites de pedidos se cuentan en Postgres (`limite_pedido`), no por
 *   réplica.
 *
 * Lo que es seguro con o sin ella: el despacho y el barrido de webhooks
 * (leases en Postgres) y el Laboratorio (latido por corrida).
 *
 * Requisito de despliegue que el código no puede cubrir: los adjuntos en
 * disco (`MEDIA_DIR`) tienen que estar en un volumen compartido por las
 * réplicas, o usar `MEDIA_STORE=bucket`.
 */
export function multiReplicaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseSaasFlag(env.MULTI_REPLICA);
}
