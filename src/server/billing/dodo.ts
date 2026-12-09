import { randomUUID } from "node:crypto";
import { baseDodo, dodoApiKey } from "@/server/billing/flag";

/**
 * saas-05 — Cliente mínimo de la API de Dodo Payments: lo único que el CRM
 * usa. Toda llamada a Dodo pasa por aquí (adaptador con contrato propio).
 *
 * Confirmado en el código de la JSBM (`src/lib/payments/dodo.ts`):
 * - autenticación `Authorization: Bearer <DODO_API_KEY>`;
 * - `POST /checkouts` con `product_cart: [{product_id, quantity}]`,
 *   `return_url`, `metadata` (texto→texto) y `customer` (`email`, `name`),
 *   más la cabecera `Idempotency-Key`; responde `session_id` y
 *   `checkout_url`;
 * - `GET /products/{id}`: el precio en unidades menores (centavos) en
 *   `price_detail.price`, `price.price` o `price`, y la moneda junto a él.
 *
 * NO confirmado: que la `metadata` del checkout llegue tal cual en el
 * `data.metadata` de los eventos `subscription.*` (la JSBM depende de ello
 * pero no lo documenta), y la forma exacta del precio de un producto de
 * suscripción (por eso un precio que no se puede leer NO bloquea el checkout:
 * solo uno leído y distinto).
 *
 * Nunca registra la llave ni el cuerpo de las respuestas (traen datos del
 * cliente).
 */

const TIEMPO_LIMITE_MS = 15_000;

export class DodoError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
    this.name = "DodoError";
  }
}

async function pedir(ruta: string, init: RequestInit = {}): Promise<{ res: Response; cuerpo: unknown }> {
  const llave = dodoApiKey();
  if (!llave) throw new DodoError("Dodo no está configurado", null);
  let res: Response;
  try {
    res = await fetch(`${baseDodo()}${ruta}`, {
      ...init,
      headers: {
        authorization: `Bearer ${llave}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(TIEMPO_LIMITE_MS),
    });
  } catch (e) {
    throw new DodoError(`Dodo no respondió: ${e instanceof Error ? e.name : "error"}`, null);
  }
  const cuerpo: unknown = await res.json().catch(() => null);
  return { res, cuerpo };
}

export type SesionCheckout = { sessionId: string; checkoutUrl: string };

export async function crearSesionCheckout(input: {
  productoId: string;
  returnUrl: string;
  metadata: Record<string, string>;
  cliente?: { email: string; name?: string };
}): Promise<SesionCheckout> {
  const { res, cuerpo } = await pedir("/checkouts", {
    method: "POST",
    headers: { "idempotency-key": randomUUID() },
    body: JSON.stringify({
      product_cart: [{ product_id: input.productoId, quantity: 1 }],
      return_url: input.returnUrl,
      metadata: input.metadata,
      ...(input.cliente ? { customer: input.cliente } : {}),
    }),
  });
  if (!res.ok) throw new DodoError(`Dodo rechazó el checkout (${res.status})`, res.status);
  const c = (cuerpo ?? {}) as Record<string, unknown>;
  const sessionId = typeof c.session_id === "string" ? c.session_id : "";
  const checkoutUrl = typeof c.checkout_url === "string" ? c.checkout_url : "";
  if (!sessionId || !/^https?:\/\//.test(checkoutUrl)) {
    throw new DodoError("Dodo no devolvió una sesión de checkout válida", res.status);
  }
  return { sessionId, checkoutUrl };
}

export type PrecioProducto = { importeUsd: number; moneda: string };

/** Lee el precio de un producto, en puro (para probar la forma). null = no se pudo leer. */
export function precioDeProducto(cuerpo: unknown): PrecioProducto | null {
  if (!cuerpo || typeof cuerpo !== "object") return null;
  const p = cuerpo as Record<string, unknown>;
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
  const detalle = obj(p.price_detail);
  const precio = obj(p.price);
  const crudo = detalle?.price ?? precio?.price ?? p.price;
  const menor = typeof crudo === "number" ? crudo : typeof crudo === "string" ? Number(crudo) : NaN;
  if (!Number.isFinite(menor) || menor <= 0) return null;
  const moneda = String(detalle?.currency ?? precio?.currency ?? p.currency ?? "USD").toUpperCase();
  return { importeUsd: Number((menor / 100).toFixed(2)), moneda };
}

/** El precio de un producto en Dodo, o null si no se pudo leer (nunca lanza). */
export async function leerPrecioProducto(productoId: string): Promise<PrecioProducto | null> {
  try {
    const { res, cuerpo } = await pedir(`/products/${encodeURIComponent(productoId)}`);
    return res.ok ? precioDeProducto(cuerpo) : null;
  } catch {
    return null;
  }
}
