import { timingSafeEqual } from "node:crypto";
import { eq, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { apiError } from "@/lib/api";
import { clientIp } from "@/lib/rate-limit";
import { limitar } from "@/server/replicas/limite";
import { renderKb } from "@/server/ai/prompts";
import { BOT_AUTH_FAILURES, comoCerebroDe } from "@/server/bot/auth";
import { credencialDelCerebro, leerSecretoDespliegue } from "@/server/brains/credencial";
import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-02 — La puerta de `/api/brains/*`: el cerebro compartido (Nea en modo
 * multi-organización) hablando en nombre de UNA organización.
 *
 * Contrato (el de `app/crm_brains.py` y `app/multiorg.py` de Nea 2.0.2):
 *
 *     Authorization: Bearer <credencialDelCerebro(secreto, organization.id)>
 *     X-Vocero-Organization: <slug de la organización (o su id)>
 *
 * Las dos cosas juntas: la cabecera dice de quién se habla y la credencial
 * prueba que quien habla puede hacerlo por ESA organización. Acertar un slug
 * sin el secreto del despliegue no sirve de nada.
 *
 * Solo existe con `SAAS=on` y `BRAIN_DEPLOYMENT_SECRET`: sin eso, 404.
 */

export type Organizacion = { id: string; slug: string | null };

function bearer(req: Request): string | null {
  const auth = req.headers.get("authorization");
  const m = auth ? /^Bearer\s+(\S+)$/i.exec(auth.trim()) : null;
  return m?.[1] ?? null;
}

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Pura: ¿la credencial es la de esa organización bajo ese secreto? */
export function credencialValida(secreto: string, organizationId: string, credencial: string): boolean {
  return iguales(credencialDelCerebro(secreto, organizationId), credencial);
}

async function organizacionPorCabecera(valor: string): Promise<Organizacion | null> {
  const [org] = await getDb()
    .select({ id: schema.organization.id, slug: schema.organization.slug })
    .from(schema.organization)
    .where(or(eq(schema.organization.slug, valor), eq(schema.organization.id, valor)))
    .limit(1);
  return org ?? null;
}

async function rechazar(req: Request): Promise<Response> {
  const fails = await limitar(`brains-api-fail:${clientIp(req.headers)}`, BOT_AUTH_FAILURES);
  return fails.allowed
    ? apiError(401, "unauthorized", "No autorizado")
    : apiError(429, "rate_limited", "Demasiados intentos fallidos");
}

/** La organización por la que habla el cerebro, o la respuesta de rechazo. */
export async function autenticarCerebro(req: Request): Promise<Organizacion | Response> {
  const secreto = leerSecretoDespliegue();
  if (!saasEnabled() || !secreto) return new Response(null, { status: 404 });

  const credencial = bearer(req);
  const cabecera = req.headers.get("x-vocero-organization")?.trim();
  if (!credencial || !cabecera) return rechazar(req);

  const org = await organizacionPorCabecera(cabecera);
  // Sin organización se compara igual contra algo, para no contestar más
  // rápido a quien adivina slugs que a quien adivina credenciales.
  const valida = credencialValida(secreto, org?.id ?? "__ninguna__", credencial);
  if (!org || !valida) return rechazar(req);
  return org;
}

/**
 * Corre un handler de `/api/bot/*` sobre la organización del cerebro. El
 * handler no se entera: ve su `requireBotKey` y su `resolveInstanceOrg()`
 * respondiendo por esa organización (`comoCerebroDe`).
 */
export async function comoCerebro(
  req: Request,
  fn: (org: Organizacion) => Promise<Response>
): Promise<Response> {
  const org = await autenticarCerebro(req);
  if (org instanceof Response) return org;
  return comoCerebroDe(org.id, () => fn(org));
}

/** 404 sin cuerpo: lo que Nea lee como «esta superficie no la tiene el CRM». */
export const noDisponible = () => new Response(null, { status: 404 });

type Json = Record<string, unknown>;

const KB_VACIO = renderKb([]);

/**
 * Pura: el contexto de `/api/brains/context` a partir de lo que ya devuelven
 * `/api/bot/context` y `/api/bot/profile`.
 *
 * En esta superficie el perfil viaja DENTRO del contexto (`agent` +
 * `knowledge`) y la IA se piensa por `/api/brains/llm`. Lo demás —contacto,
 * conversación, lead, anuncio, citas— es el contexto de siempre.
 */
export function armarContextoCerebro(contexto: Json, perfil: Json | null): Json {
  const p = (perfil?.profile ?? null) as Json | null;
  // `renderKb` dice «(knowledge base vacío)» cuando no hay nada; aquí vacío es
  // una lista vacía, no un bloque con esa frase dentro del prompt.
  const kb =
    typeof perfil?.kb === "string" && perfil.kb.trim() && perfil.kb !== KB_VACIO ? perfil.kb : null;
  const llm = perfil?.llm as { model?: unknown } | null | undefined;
  const modelo = llm && typeof llm.model === "string" && llm.model.trim() ? llm.model : null;
  return {
    ...contexto,
    agent: p ?? {},
    knowledge: kb ? [{ kind: "block", content: kb }] : [],
    llm: modelo ? { path: "/api/brains/llm", model: modelo } : null,
  };
}
