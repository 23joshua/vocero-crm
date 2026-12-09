import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-05 — El cobro con Dodo Payments es un CONECTOR OPCIONAL (constitución
 * II, patrón ADR-001): apagado por defecto, detrás de bandera y aislado tras
 * este módulo. Solo existe con las tres cosas:
 *
 * - `SAAS=on` (sin SaaS no hay planes que cobrar);
 * - `DODO_API_KEY` (crear la sesión de checkout);
 * - `DODO_WEBHOOK_SECRET` (verificar los eventos; formato `whsec_<base64>`).
 *
 * Sin cualquiera de ellas, `/api/saas/checkout`, `/api/webhooks/dodo` y el
 * mock responden 404 y la UI no ofrece «Assinar». Su fallo nunca bloquea el
 * núcleo: el negocio sigue en su plan y la bandeja sigue funcionando.
 *
 * Se lee de `process.env` directo, como `saasEnabled()`: una variable de
 * Dodo mal puesta apaga el conector, no tumba la validación del entorno.
 */

export type EntornoDodo = "test_mode" | "live_mode";

type Env = Record<string, string | undefined>;

/** Un valor sin rellenar (`REEMPLAZA_…` de `.env.example`) cuenta como ausente. */
function valor(raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v || v.startsWith("REEMPLAZA")) return null;
  return v;
}

/** `test_mode` por defecto; un valor que no sea uno de los dos apaga el conector. */
export function entornoDodo(env: Env = process.env): EntornoDodo | null {
  const v = (env.DODO_ENVIRONMENT ?? "").trim();
  if (!v) return "test_mode";
  return v === "test_mode" || v === "live_mode" ? v : null;
}

export function dodoApiKey(env: Env = process.env): string | null {
  return valor(env.DODO_API_KEY);
}

export function dodoWebhookSecret(env: Env = process.env): string | null {
  return valor(env.DODO_WEBHOOK_SECRET);
}

export function dodoActivo(env: Env = process.env): boolean {
  return (
    saasEnabled(env) &&
    dodoApiKey(env) !== null &&
    dodoWebhookSecret(env) !== null &&
    entornoDodo(env) !== null
  );
}

/**
 * La base de la API de Dodo. Confirmado en el código de la JSBM
 * (`src/lib/payments/dodo.ts`): `https://test.dodopayments.com` en
 * test_mode y `https://live.dodopayments.com` en live_mode. `DODO_BASE_URL`
 * solo se pone para apuntar al mock en las pruebas.
 */
export function baseDodo(env: Env = process.env): string {
  const propia = (env.DODO_BASE_URL ?? "").trim();
  if (propia) return propia.replace(/\/+$/, "");
  return entornoDodo(env) === "live_mode"
    ? "https://live.dodopayments.com"
    : "https://test.dodopayments.com";
}
