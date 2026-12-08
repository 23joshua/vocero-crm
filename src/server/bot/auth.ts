import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
import { getDb, schema } from "@/lib/db";
import { apiError } from "@/lib/api";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { markBotSeen } from "@/server/bot/status";
import { saasEnabled } from "@/server/saas/flag";

/**
 * Autenticación de la API de servicio `/api/bot/*`.
 *
 * Esta superficie NO la consume el navegador: la consume un cerebro externo
 * (un microservicio propio del operador, en su mismo servidor) que quiere
 * conducir la conversación sin que el token de WhatsApp salga del CRM.
 * Header `X-API-Key` (o `Authorization: Bearer`) contra `BOT_API_KEY` (env),
 * comparación en tiempo constante. Sin `BOT_API_KEY` configurada, toda la superficie responde 401.
 *
 * Primero se autentica y DESPUÉS se cuenta. Antes había un solo cubo global
 * contado antes de mirar la key: 600 requests anónimos por minuto dejaban al
 * cerebro en 429 el resto de la ventana, y los clientes sin respuesta.
 */

const MIN_KEY_LENGTH = 16;

/** La superficie está abierta: hay `BOT_API_KEY` y no es débil. Una key
 *  corta equivale a no tenerla (todo responde 401). */
export function isBotKeyConfigured(): boolean {
  const key = process.env.BOT_API_KEY;
  return typeof key === "string" && key.length >= MIN_KEY_LENGTH;
}

/**
 * Presupuesto del cerebro AUTENTICADO: 1200/min (20/s sostenidos). Nea hace
 * ~4-10 llamadas por turno de cliente (contexto, "escribiendo…", 1-3
 * mensajes y, cuando aplica, ficha, handoff, agenda o adjuntos): alcanza para
 * 120-300 turnos por minuto, por encima del pico de un solo negocio. Un
 * cerebro desbocado en un bucle queda en 20/s, carga que el monolito absorbe
 * sin que la bandeja lo note.
 */
export const BOT_API_BUDGET = { windowMs: 60_000, max: 1200 };

/**
 * Autenticaciones FALLIDAS por IP: 30/min, y luego 429. Jamás tocan el
 * presupuesto de arriba, y una key correcta pasa aunque su IP esté frenada:
 * detrás del mismo proxy (o sin proxy, donde todo es "local") el cerebro puede
 * compartir IP con quien inunda. Adivinar la key tampoco es el riesgo: mide
 * 16+ caracteres.
 */
export const BOT_AUTH_FAILURES = { windowMs: 60_000, max: 30 };

/**
 * 036 — La llave llega en `X-API-Key` o, para `/api/bot/llm`, como
 * `Authorization: Bearer`: es lo que manda el SDK de OpenAI del cerebro, que
 * apunta su `base_url` al CRM y no sabe de cabeceras propias.
 */
function llaveDe(req: Request): string | null {
  const directa = req.headers.get("x-api-key");
  if (directa) return directa;
  const auth = req.headers.get("authorization");
  const m = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null;
  return m?.[1] ?? null;
}

/**
 * saas-02 — El alcance de UNA organización, puesto por `/api/brains/*`
 * después de verificar la credencial del cerebro compartido.
 *
 * Dentro del alcance, los handlers de `/api/bot/*` corren tal cual pero sobre
 * esa organización: `requireBotKey` no pide `BOT_API_KEY` (la credencial ya
 * se verificó) y `resolveInstanceOrg()` devuelve la organización del alcance.
 * Así `/api/brains/*` no copia la lógica de `/api/bot/*`: lo que cambie allá
 * llega aquí solo.
 *
 * Nadie más lo abre: solo `src/server/brains/puerta.ts`. En globalThis porque
 * Next puede evaluar este módulo más de una vez y todas las copias deben ver
 * el mismo alcance.
 */
type Alcance = { organizationId: string };
const globalForAlcance = globalThis as unknown as {
  __voceroAlcanceCerebro?: AsyncLocalStorage<Alcance>;
};
function alcance(): AsyncLocalStorage<Alcance> {
  if (!globalForAlcance.__voceroAlcanceCerebro) {
    globalForAlcance.__voceroAlcanceCerebro = new AsyncLocalStorage<Alcance>();
  }
  return globalForAlcance.__voceroAlcanceCerebro;
}

export function comoCerebroDe<T>(organizationId: string, fn: () => Promise<T>): Promise<T> {
  if (!organizationId) throw new Error("comoCerebroDe(): organizationId vacío");
  return alcance().run({ organizationId }, fn);
}

export function requireBotKey(req: Request): Response | null {
  const enAlcance = alcance().getStore();
  if (enAlcance) {
    markBotSeen();
    // Presupuesto POR organización: con un cubo global, un negocio con mucho
    // tráfico dejaría sin servicio al cerebro de los demás.
    const rl = checkRateLimit(`brains-api:${enAlcance.organizationId}`, BOT_API_BUDGET);
    if (!rl.allowed) return apiError(429, "rate_limited", "Demasiadas solicitudes");
    return null;
  }
  // saas-01 — En el SaaS esta superficie no existe: cada ruta actúa sobre
  // `resolveInstanceOrg()`, «la única organización», y con varios negocios
  // eso sería escribir en la bandeja de otro. 404 y no 401, como las
  // superficies apagadas por bandera: no hay nada que revelar.
  if (saasEnabled()) return new Response(null, { status: 404 });
  if (!validBotKey(llaveDe(req))) {
    const ip = clientIp(req.headers);
    const fails = checkRateLimit(`bot-api-fail:${ip}`, BOT_AUTH_FAILURES);
    return fails.allowed
      ? apiError(401, "unauthorized", "No autorizado")
      : apiError(429, "rate_limited", "Demasiados intentos fallidos");
  }
  // «Quién responde»: la única huella que deja el cerebro externo en el CRM.
  // Se marca al autenticar, antes del presupuesto: un cerebro frenado por 429
  // sigue siendo el que contesta.
  markBotSeen();
  const rl = checkRateLimit("bot-api", BOT_API_BUDGET);
  if (!rl.allowed) return apiError(429, "rate_limited", "Demasiadas solicitudes");
  return null;
}

function validBotKey(provided: string | null): boolean {
  const expected = process.env.BOT_API_KEY;
  if (!expected || !isBotKeyConfigured() || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Organización única de la instancia (self-hosted, un negocio). Cacheada en
 * memoria: la instancia jamás cambia de organización en runtime.
 */
let cachedOrgId: string | null = null;

export async function resolveInstanceOrg(): Promise<string | null> {
  // saas-02 — Dentro del alcance del cerebro, la organización es la suya.
  const enAlcance = alcance().getStore();
  if (enAlcance) return enAlcance.organizationId;
  // saas-01 — Con varios negocios no hay «la organización de la instancia».
  // Falla cerrado: quien la pida no actúa sobre nadie, en vez de actuar sobre
  // el primer negocio que devuelva la base.
  if (saasEnabled()) return null;
  if (cachedOrgId) return cachedOrgId;
  const db = getDb();
  const rows = await db
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .limit(1);
  cachedOrgId = rows[0]?.id ?? null;
  return cachedOrgId;
}

/** Solo para tests. */
export function resetInstanceOrgCache(): void {
  cachedOrgId = null;
}
