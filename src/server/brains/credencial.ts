import { createHmac } from "node:crypto";

/**
 * saas-01 — La credencial con la que el cerebro compartido (Nea en modo
 * multi-organización) actúa en nombre de UNA organización.
 *
 * El CRM y el cerebro comparten un solo secreto, el del despliegue
 * (`BRAIN_DEPLOYMENT_SECRET`). Ninguno guarda la credencial de cada negocio:
 * los dos la DERIVAN igual, así que no hay nada por organización que guardar,
 * rotar ni filtrar.
 *
 *     credencial(org) = base64url(HMAC-SHA256(secreto, "vocero:cerebro:v1:{org}"))
 *
 * El dominio y el formato (base64url SIN relleno) son contrato con
 * `app/multiorg.py` de Nea: un carácter de diferencia y ninguna credencial
 * coincide. `tests/unit/saas-base.test.ts` fija valores calculados aparte.
 */
export const DOMINIO_CREDENCIAL = "vocero:cerebro:v1";

/** Por debajo de esto el secreto se trata como ausente: se adivina. */
export const MIN_SECRETO_DESPLIEGUE = 32;

export function credencialDelCerebro(secretoDespliegue: string, organizationId: string): string {
  if (!organizationId) {
    throw new Error("credencialDelCerebro(): organizationId vacío");
  }
  return createHmac("sha256", secretoDespliegue)
    .update(`${DOMINIO_CREDENCIAL}:${organizationId}`)
    .digest("base64url");
}

/** El secreto del despliegue, o `null` si falta o es demasiado corto. */
export function leerSecretoDespliegue(
  env: Record<string, string | undefined> = process.env
): string | null {
  const secreto = env.BRAIN_DEPLOYMENT_SECRET;
  if (typeof secreto !== "string" || secreto.length < MIN_SECRETO_DESPLIEGUE) return null;
  return secreto;
}
