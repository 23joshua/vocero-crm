import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * saas-05 — Firma de los webhooks de Dodo (Standard Webhooks). Pura: sin
 * base ni entorno, para probarla sola.
 *
 * Confirmado en el código de la JSBM (`src/app/api/webhooks/dodo/route.ts`):
 * - cabeceras `webhook-id`, `webhook-timestamp` (segundos Unix) y
 *   `webhook-signature`;
 * - el secreto es `whsec_<base64>`: la llave del HMAC son los bytes
 *   decodificados de la parte en base64;
 * - se firma `"{webhook-id}.{webhook-timestamp}.{cuerpo crudo}"` con
 *   HMAC-SHA256 y la firma va en base64;
 * - `webhook-signature` trae una o más entradas `v1,<firma>` separadas por
 *   espacios (rotación de secretos): basta con que una coincida;
 * - tolerancia de 300 s entre el timestamp y el reloj (anti-repetición).
 */

export const TOLERANCIA_FIRMA_S = 300;

export type ResultadoFirma =
  | { ok: true }
  | { ok: false; motivo: "sin_cabeceras" | "fuera_de_tiempo" | "firma_invalida" | "sin_secreto" };

function llaveDe(secreto: string): Buffer {
  const base = secreto.startsWith("whsec_") ? secreto.slice("whsec_".length) : secreto;
  return Buffer.from(base, "base64");
}

/** La firma `v1,<base64>` de un cuerpo. La usan el mock y las pruebas. */
export function firmarDodo(secreto: string, webhookId: string, timestamp: string, cuerpo: string): string {
  const firma = createHmac("sha256", llaveDe(secreto))
    .update(`${webhookId}.${timestamp}.${cuerpo}`)
    .digest("base64");
  return `v1,${firma}`;
}

export function verificarFirmaDodo(input: {
  secreto: string;
  webhookId: string | null | undefined;
  timestamp: string | null | undefined;
  firma: string | null | undefined;
  cuerpo: string;
  ahoraMs?: number;
}): ResultadoFirma {
  const webhookId = input.webhookId?.trim();
  const timestamp = input.timestamp?.trim();
  const cabecera = input.firma?.trim();
  if (!webhookId || !timestamp || !cabecera) return { ok: false, motivo: "sin_cabeceras" };
  const llave = llaveDe(input.secreto);
  if (!llave.length) return { ok: false, motivo: "sin_secreto" };

  const ts = Number(timestamp);
  const ahora = Math.floor((input.ahoraMs ?? Date.now()) / 1000);
  if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(ts) || Math.abs(ahora - ts) > TOLERANCIA_FIRMA_S) {
    return { ok: false, motivo: "fuera_de_tiempo" };
  }

  const esperada = Buffer.from(
    createHmac("sha256", llave).update(`${webhookId}.${timestamp}.${input.cuerpo}`).digest("base64")
  );
  const coincide = cabecera.split(/\s+/).some((entrada) => {
    const [, version, firma] = entrada.match(/^(v\d+),(.+)$/) ?? [];
    if (version !== "v1" || !firma) return false;
    const dada = Buffer.from(firma);
    return dada.length === esperada.length && timingSafeEqual(dada, esperada);
  });
  return coincide ? { ok: true } : { ok: false, motivo: "firma_invalida" };
}
