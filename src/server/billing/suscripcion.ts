import { desc, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

/**
 * saas-05 — La suscripción de Dodo que sostiene el plan de un negocio, para
 * «Plano X · renova em …». Si el plan lo puso el super-administrador (o no
 * hay ninguno), se enseña la última suscripción conocida, para que el estado
 * «cancelada» o «em espera» no desaparezca.
 */

export type EstadoSuscripcion = {
  id: string;
  planId: string | null;
  ciclo: "mensal" | "anual" | null;
  estado: string;
  periodoFin: string | null;
  /** ¿Es la que sostiene el plan actual? */
  vigente: boolean;
};

type Fila = typeof schema.billingSuscripcion.$inferSelect;

function aEstado(f: Fila, vigenteId: string | null): EstadoSuscripcion {
  return {
    id: f.id,
    planId: f.planId,
    ciclo: f.ciclo,
    estado: f.estado,
    periodoFin: f.periodoFin?.toISOString() ?? null,
    vigente: f.id === vigenteId,
  };
}

export async function suscripcionDe(organizationId: string): Promise<EstadoSuscripcion | null> {
  const db = getDb();
  const [actual] = await db
    .select({ subId: schema.saasSuscripcion.dodoSuscripcionId })
    .from(schema.saasSuscripcion)
    .where(scoped(schema.saasSuscripcion.organizationId, organizationId))
    .limit(1);
  const vigenteId = actual?.subId ?? null;
  const filas = await db
    .select()
    .from(schema.billingSuscripcion)
    .where(scoped(schema.billingSuscripcion.organizationId, organizationId))
    .orderBy(desc(schema.billingSuscripcion.ultimoEventoAt))
    .limit(10);
  const elegida = filas.find((f) => f.id === vigenteId) ?? filas[0];
  return elegida ? aEstado(elegida, vigenteId) : null;
}

/** Para el panel: la suscripción de cada negocio (los que tienen). */
export async function suscripcionesDe(organizationIds: string[]): Promise<Map<string, EstadoSuscripcion>> {
  const out = new Map<string, EstadoSuscripcion>();
  if (!organizationIds.length) return out;
  const db = getDb();
  // El panel del super-administrador es la única vista entre negocios: la
  // consulta va por la lista explícita de organizaciones.
  const vigentes = await db
    .select({ org: schema.saasSuscripcion.organizationId, subId: schema.saasSuscripcion.dodoSuscripcionId })
    .from(schema.saasSuscripcion)
    .where(inArray(schema.saasSuscripcion.organizationId, organizationIds));
  const vigentePorOrg = new Map(vigentes.map((v) => [v.org, v.subId]));
  const filas = await db
    .select()
    .from(schema.billingSuscripcion)
    .where(inArray(schema.billingSuscripcion.organizationId, organizationIds))
    .orderBy(desc(schema.billingSuscripcion.ultimoEventoAt));
  for (const f of filas) {
    const vigenteId = vigentePorOrg.get(f.organizationId) ?? null;
    const ya = out.get(f.organizationId);
    if (!ya || (!ya.vigente && f.id === vigenteId)) out.set(f.organizationId, aEstado(f, vigenteId));
  }
  return out;
}
