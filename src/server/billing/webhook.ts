import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { listarPlanes } from "@/server/saas/planes";
import { dodoWebhookSecret, entornoDodo, type EntornoDodo } from "@/server/billing/flag";
import { verificarFirmaDodo } from "@/server/billing/firma";
import {
  accionDeEvento,
  cuerpoWebhook,
  datosDeSuscripcion,
  decidirReclamo,
  estadoPorEvento,
  instanteDelEvento,
  type Accion,
  type Ciclo,
  type DatosSuscripcion,
} from "@/server/billing/eventos";

/**
 * saas-05 — El webhook de Dodo: verificar, deduplicar y aplicar.
 *
 * - Firma inválida o fuera de tiempo → 401. Cabeceras que faltan → 400.
 * - Un `webhook-id` ya procesado → 200 `duplicado` sin tocar nada.
 * - `subscription.active/renewed` → el negocio pasa al plan de la metadata.
 * - `on_hold/cancelled/expired/failed/paused` → vuelve al plan por defecto,
 *   SOLO si esa suscripción es la que sostiene su plan actual.
 * - Un evento más viejo que el último aplicado a la suscripción no la pisa.
 * - Un evento que no se sabe de qué negocio es → 200 `ignorado` (no hay a
 *   quién aplicarlo; reintentarlo no lo arreglaría).
 *
 * Nunca se registra el cuerpo (trae datos del cliente) ni el secreto.
 */

export type RespuestaWebhook = { status: number; body: Record<string, unknown> };

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function recibirWebhookDodo(cuerpo: string, cabeceras: Headers): Promise<RespuestaWebhook> {
  const secreto = dodoWebhookSecret();
  const entorno = entornoDodo();
  if (!secreto || !entorno) return { status: 404, body: {} };

  const webhookId = cabeceras.get("webhook-id")?.trim() ?? "";
  const timestamp = cabeceras.get("webhook-timestamp")?.trim() ?? "";
  const firma = verificarFirmaDodo({
    secreto,
    webhookId,
    timestamp,
    firma: cabeceras.get("webhook-signature"),
    cuerpo,
  });
  if (!firma.ok) {
    if (firma.motivo === "sin_cabeceras") return { status: 400, body: { error: "cabeceras_incompletas" } };
    console.warn(`[dodo] webhook rechazado: ${firma.motivo}`);
    return { status: 401, body: { error: "firma_invalida" } };
  }
  if (webhookId.length > 200) return { status: 400, body: { error: "webhook_id_invalido" } };

  let json: unknown;
  try {
    json = JSON.parse(cuerpo);
  } catch {
    return { status: 400, body: { error: "cuerpo_invalido" } };
  }
  const parsed = cuerpoWebhook.safeParse(json);
  if (!parsed.success) return { status: 400, body: { error: "cuerpo_invalido" } };

  const tipo = parsed.data.type;
  const datos = datosDeSuscripcion(parsed.data.data);
  const ocurrido = instanteDelEvento(parsed.data.timestamp, timestamp);
  const accionBase = accionDeEvento(tipo);

  const organizationId = await negocioDelEvento(datos);
  if (!organizationId) {
    console.warn(`[dodo] evento ${tipo} sin negocio conocido; se ignora`);
    return { status: 200, body: { recibido: true, ignorado: "sin_negocio" } };
  }

  const huella = createHash("sha256").update(cuerpo).digest("hex");
  const reclamo = await reclamar({ entorno, webhookId, organizationId, tipo, huella });
  if (reclamo === "duplicado") return { status: 200, body: { recibido: true, duplicado: true } };
  if (reclamo === "en_curso") return { status: 409, body: { error: "en_curso" } };

  const db = getDb();
  try {
    const accion = await db.transaction((tx) =>
      aplicar(tx, { entorno, tipo, accionBase, datos, ocurrido, organizationId })
    );
    await db
      .update(schema.billingWebhookEvento)
      .set({ estado: "procesado", accion, procesadoAt: new Date(), ultimoError: null, updatedAt: new Date() })
      .where(
        and(
          eq(schema.billingWebhookEvento.entorno, entorno),
          eq(schema.billingWebhookEvento.webhookId, webhookId)
        )
      );
    return { status: 200, body: { recibido: true, accion } };
  } catch (e) {
    const mensaje = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    console.error(`[dodo] no se pudo procesar ${tipo}:`, mensaje);
    await db
      .update(schema.billingWebhookEvento)
      .set({ estado: "fallido", ultimoError: mensaje, updatedAt: new Date() })
      .where(
        and(
          eq(schema.billingWebhookEvento.entorno, entorno),
          eq(schema.billingWebhookEvento.webhookId, webhookId)
        )
      )
      .catch(() => undefined);
    return { status: 500, body: { error: "no_procesado" } };
  }
}

/** El negocio: el de la suscripción ya conocida o, si es nueva, el de la metadata. */
async function negocioDelEvento(datos: DatosSuscripcion): Promise<string | null> {
  const db = getDb();
  if (datos.suscripcionId) {
    const [conocida] = await db
      .select({ organizationId: schema.billingSuscripcion.organizationId })
      .from(schema.billingSuscripcion)
      .where(eq(schema.billingSuscripcion.id, datos.suscripcionId))
      .limit(1);
    // La primera metadata que ató la suscripción a un negocio manda.
    if (conocida) return conocida.organizationId;
  }
  if (!datos.organizationId) return null;
  const [org] = await db
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(eq(schema.organization.id, datos.organizationId))
    .limit(1);
  return org?.id ?? null;
}

async function reclamar(input: {
  entorno: EntornoDodo;
  webhookId: string;
  organizationId: string;
  tipo: string;
  huella: string;
}): Promise<"procesar" | "duplicado" | "en_curso"> {
  const db = getDb();
  const nuevas = await db
    .insert(schema.billingWebhookEvento)
    .values({ ...input, estado: "procesando", intentos: 1 })
    .onConflictDoNothing()
    .returning({ webhookId: schema.billingWebhookEvento.webhookId });
  if (nuevas.length) return "procesar";

  const clave = and(
    eq(schema.billingWebhookEvento.entorno, input.entorno),
    eq(schema.billingWebhookEvento.webhookId, input.webhookId)
  );
  const [existente] = await db
    .select({
      estado: schema.billingWebhookEvento.estado,
      intentos: schema.billingWebhookEvento.intentos,
      updatedAt: schema.billingWebhookEvento.updatedAt,
    })
    .from(schema.billingWebhookEvento)
    .where(clave)
    .limit(1);
  if (!existente) return "en_curso";
  const decision = decidirReclamo(existente);
  if (decision !== "reintentar") return decision;
  // Reclamo optimista: si otro proceso lo tomó entre medias, no se repite.
  const tomadas = await db
    .update(schema.billingWebhookEvento)
    .set({ estado: "procesando", intentos: existente.intentos + 1, updatedAt: new Date() })
    .where(
      and(
        clave,
        eq(schema.billingWebhookEvento.estado, existente.estado),
        eq(schema.billingWebhookEvento.updatedAt, existente.updatedAt)
      )
    )
    .returning({ webhookId: schema.billingWebhookEvento.webhookId });
  return tomadas.length ? "procesar" : "en_curso";
}

async function aplicar(
  tx: Tx,
  input: {
    entorno: EntornoDodo;
    tipo: string;
    accionBase: Accion;
    datos: DatosSuscripcion;
    ocurrido: Date;
    organizationId: string;
  }
): Promise<string> {
  const { datos, organizationId } = input;
  if (input.accionBase === "ignorar") return "ignorar";
  if (!datos.suscripcionId) return "sin_suscripcion";
  const subId = datos.suscripcionId;

  const [previa] = await tx
    .select()
    .from(schema.billingSuscripcion)
    .where(scoped(schema.billingSuscripcion.organizationId, organizationId, eq(schema.billingSuscripcion.id, subId)))
    .limit(1);
  if (previa && previa.ultimoEventoAt.getTime() > input.ocurrido.getTime()) return "antiguo";

  // El plan: el de la metadata si existe; si no, el que tenga ese producto; si
  // no, el que ya tenía la suscripción.
  const planes = await listarPlanes();
  const porMetadata = planes.find((p) => p.id === datos.planId);
  const porProducto = datos.productoId
    ? planes.find((p) => p.dodoProdutoMensal === datos.productoId || p.dodoProdutoAnual === datos.productoId)
    : undefined;
  const plan = porMetadata ?? porProducto ?? planes.find((p) => p.id === previa?.planId);
  const ciclo: Ciclo | null =
    datos.ciclo ??
    (porProducto && datos.productoId
      ? porProducto.dodoProdutoAnual === datos.productoId
        ? "anual"
        : "mensal"
      : (previa?.ciclo ?? null));

  const fila = {
    organizationId,
    entorno: input.entorno,
    planId: plan?.id ?? null,
    ciclo,
    estado: (datos.estado ?? estadoPorEvento(input.tipo)).slice(0, 40),
    clienteId: datos.clienteId ?? previa?.clienteId ?? null,
    produtoId: datos.productoId ?? previa?.produtoId ?? null,
    periodoFin: datos.periodoFin ?? previa?.periodoFin ?? null,
    ultimoEventoAt: input.ocurrido,
    updatedAt: new Date(),
  };
  await tx
    .insert(schema.billingSuscripcion)
    .values({ id: subId, ...fila })
    .onConflictDoUpdate({ target: schema.billingSuscripcion.id, set: fila });

  if (input.accionBase === "registrar") return "registrar";

  if (input.accionBase === "activar") {
    if (!plan) return "sin_plan";
    await tx
      .insert(schema.saasSuscripcion)
      .values({ organizationId, planId: plan.id, dodoSuscripcionId: subId })
      .onConflictDoUpdate({
        target: schema.saasSuscripcion.organizationId,
        set: { planId: plan.id, dodoSuscripcionId: subId, updatedAt: new Date() },
      });
    return "activar";
  }

  // Restringir: solo si ESTA suscripción sostiene el plan actual. Sin fila en
  // saas_suscripcion, rige el plan por defecto.
  const quitadas = await tx
    .delete(schema.saasSuscripcion)
    .where(
      scoped(
        schema.saasSuscripcion.organizationId,
        organizationId,
        eq(schema.saasSuscripcion.dodoSuscripcionId, subId)
      )
    )
    .returning({ organizationId: schema.saasSuscripcion.organizationId });
  return quitadas.length ? "restringir" : "restringir_sin_efecto";
}
