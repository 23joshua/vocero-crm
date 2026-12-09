import { z } from "zod";

/**
 * saas-05 — Los eventos de Dodo, en puro: la forma del cuerpo, qué hace cada
 * tipo y la decisión de idempotencia. Sin base, para probarlo solo.
 *
 * Forma del cuerpo — confirmada en el código de la JSBM
 * (`src/app/api/webhooks/dodo/route.ts` y `src/services/DodoWebhookService.ts`):
 * `{ business_id, type, timestamp, data }`, y en `data` de una suscripción:
 * `subscription_id`, `status`, `product_id`, `customer` (`customer_id`,
 * `email`, `name`) y `metadata` (lo que el CRM mandó al crear el checkout).
 *
 * NO confirmado (la JSBM también lo lee con respaldos): el campo exacto del fin
 * del periodo pagado. Se prueba `next_billing_date`, luego
 * `current_period_end` y `period_end`, en ese orden.
 */

export type Ciclo = "mensal" | "anual";
export const CICLOS = ["mensal", "anual"] as const;

/** Qué le hace un evento al plan del negocio. */
export type Accion = "activar" | "restringir" | "registrar" | "ignorar";

const ACTIVAN = new Set(["subscription.active", "subscription.renewed"]);
const RESTRINGEN = new Set([
  "subscription.on_hold",
  "subscription.cancelled",
  "subscription.expired",
  // Como en la JSBM: un pago fallido al crear la suscripción y una pausa
  // tampoco sostienen un plan pagado.
  "subscription.failed",
  "subscription.paused",
]);
/**
 * Cambian datos de la suscripción (estado, periodo) sin decidir el plan: un
 * cambio de producto hecho desde el panel de Dodo no trae nuestro `plan_id`
 * al día, así que el plan lo sigue decidiendo el super-administrador.
 */
const REGISTRAN = new Set(["subscription.plan_changed", "subscription.updated"]);

export function accionDeEvento(tipo: string): Accion {
  if (ACTIVAN.has(tipo)) return "activar";
  if (RESTRINGEN.has(tipo)) return "restringir";
  if (REGISTRAN.has(tipo)) return "registrar";
  return "ignorar";
}

/** El estado que se guarda cuando `data.status` no viene. */
export function estadoPorEvento(tipo: string): string {
  const propios: Record<string, string> = {
    "subscription.active": "active",
    "subscription.renewed": "active",
    "subscription.on_hold": "on_hold",
    "subscription.cancelled": "cancelled",
    "subscription.expired": "expired",
    "subscription.failed": "failed",
    "subscription.paused": "paused",
  };
  return propios[tipo] ?? "active";
}

const registro = z.record(z.string(), z.unknown());

export const cuerpoWebhook = z.object({
  business_id: z.string().nullish(),
  type: z.string().trim().min(1).max(100),
  timestamp: z.union([z.string(), z.number()]).nullish(),
  data: registro.nullish(),
});
export type CuerpoWebhook = z.infer<typeof cuerpoWebhook>;

export type DatosSuscripcion = {
  suscripcionId: string | null;
  estado: string | null;
  productoId: string | null;
  clienteId: string | null;
  /** De la metadata que puso el CRM al crear el checkout. */
  organizationId: string | null;
  planId: string | null;
  ciclo: Ciclo | null;
  periodoFin: Date | null;
};

function texto(o: Record<string, unknown> | undefined, clave: string): string | null {
  const v = o?.[clave];
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;
}

function objeto(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function fecha(o: Record<string, unknown>, clave: string): Date | null {
  const v = o[clave];
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function datosDeSuscripcion(data: Record<string, unknown> | null | undefined): DatosSuscripcion {
  const d = data ?? {};
  const metadata = objeto(d.metadata);
  const cliente = objeto(d.customer);
  const ciclo = texto(metadata, "ciclo");
  return {
    suscripcionId: texto(d, "subscription_id"),
    estado: texto(d, "status"),
    productoId: texto(d, "product_id"),
    clienteId: texto(d, "customer_id") ?? texto(cliente, "customer_id") ?? texto(cliente, "id"),
    organizationId: texto(metadata, "organization_id"),
    planId: texto(metadata, "plan_id"),
    ciclo: ciclo === "mensal" || ciclo === "anual" ? ciclo : null,
    periodoFin: fecha(d, "next_billing_date") ?? fecha(d, "current_period_end") ?? fecha(d, "period_end"),
  };
}

/** Cuándo ocurrió el evento: el `timestamp` del cuerpo o, sin él, el de la cabecera. */
export function instanteDelEvento(timestamp: string | number | null | undefined, cabecera: string): Date {
  if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
    return new Date(timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp);
  }
  if (typeof timestamp === "string" && timestamp.trim()) {
    const d = new Date(timestamp);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(Number(cabecera) * 1000);
}

/**
 * Idempotencia por `webhook-id`. Ante una fila que ya existe:
 * - `procesado` → duplicado: 200 sin hacer nada;
 * - `fallido` → se reintenta (Dodo reenvía lo que no recibió con 2xx);
 * - `procesando` reciente → hay otro proceso con él: 409 para que Dodo
 *   reintente después; `procesando` viejo (el proceso murió) → se reintenta.
 */
export const RECLAMO_VENCIDO_MS = 2 * 60_000;

export type DecisionReclamo = "duplicado" | "reintentar" | "en_curso";

export function decidirReclamo(
  existente: { estado: "procesando" | "procesado" | "fallido"; updatedAt: Date },
  ahora: Date = new Date()
): DecisionReclamo {
  if (existente.estado === "procesado") return "duplicado";
  if (existente.estado === "fallido") return "reintentar";
  return ahora.getTime() - existente.updatedAt.getTime() > RECLAMO_VENCIDO_MS ? "reintentar" : "en_curso";
}
