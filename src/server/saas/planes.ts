import { and, asc, count, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  PLANES_INICIALES,
  RECURSOS,
  agentePuedeContestar,
  agotados,
  cabe,
  inicioDelPeriodo,
  mensajeDeLimite,
  periodoDe,
  type Limites,
  type Recurso,
  type Uso,
} from "@/server/saas/limites";
import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-03 — Planes y uso contra la base. Todo es no-op con `SAAS` apagada:
 * la instalación de un negocio no tiene planes ni límites.
 */

export type Plan = { id: string; nombre: string; porDefecto: boolean; orden: number } & Limites;

function aPlan(f: typeof schema.saasPlan.$inferSelect): Plan {
  return {
    id: f.id,
    nombre: f.nombre,
    porDefecto: f.porDefecto,
    orden: f.orden,
    mensajesMes: f.mensajesMes,
    usuarios: f.usuarios,
    iaMes: f.iaMes,
    laboratorioMes: f.laboratorioMes,
  };
}

/** Siembra los planes iniciales si el catálogo está vacío (re-ejecutable). */
let sembrado = false;
export async function asegurarPlanes(): Promise<void> {
  if (sembrado) return;
  const db = getDb();
  const [hay] = await db.select({ n: count() }).from(schema.saasPlan);
  if (!hay?.n) {
    await db.insert(schema.saasPlan).values([...PLANES_INICIALES]).onConflictDoNothing();
  }
  sembrado = true;
}

export async function listarPlanes(): Promise<Plan[]> {
  await asegurarPlanes();
  const leer = () => getDb().select().from(schema.saasPlan).orderBy(asc(schema.saasPlan.orden));
  let filas = await leer();
  if (!filas.length) {
    // El catálogo se vació después de sembrar (base restaurada): se vuelve a
    // sembrar en vez de dejar a todos los negocios sin plan.
    sembrado = false;
    await asegurarPlanes();
    filas = await leer();
  }
  return filas.map(aPlan);
}

/** El plan del negocio: el suyo o, sin fila, el por defecto. */
export async function planDe(organizationId: string): Promise<Plan> {
  const planes = await listarPlanes();
  const [sus] = await getDb()
    .select({ planId: schema.saasSuscripcion.planId })
    .from(schema.saasSuscripcion)
    .where(scoped(schema.saasSuscripcion.organizationId, organizationId))
    .limit(1);
  const plan =
    planes.find((p) => p.id === sus?.planId) ?? planes.find((p) => p.porDefecto) ?? planes[0];
  if (!plan) throw new Error("saas: no hay planes");
  return plan;
}

export async function usoDe(organizationId: string, ahora = new Date()): Promise<Uso> {
  const db = getDb();
  const [contadores] = await db
    .select({ mensajes: schema.saasUso.mensajes, ia: schema.saasUso.ia })
    .from(schema.saasUso)
    .where(
      and(
        scoped(schema.saasUso.organizationId, organizationId),
        eq(schema.saasUso.periodo, periodoDe(ahora))
      )
    )
    .limit(1);
  const [miembros] = await db
    .select({ n: count() })
    .from(schema.member)
    .where(scoped(schema.member.organizationId, organizationId));
  const [corridas] = await db
    .select({ n: count() })
    .from(schema.agentTestRun)
    .where(
      and(
        scoped(schema.agentTestRun.organizationId, organizationId),
        gte(schema.agentTestRun.startedAt, inicioDelPeriodo(ahora))
      )
    );
  return {
    mensajesMes: contadores?.mensajes ?? 0,
    usuarios: miembros?.n ?? 0,
    iaMes: contadores?.ia ?? 0,
    laboratorioMes: corridas?.n ?? 0,
  };
}

async function sumar(organizationId: string, campo: "mensajes" | "ia"): Promise<void> {
  const columna = schema.saasUso[campo];
  await getDb()
    .insert(schema.saasUso)
    .values({ organizationId, periodo: periodoDe(new Date()), [campo]: 1 })
    .onConflictDoUpdate({
      target: [schema.saasUso.organizationId, schema.saasUso.periodo],
      set: { [campo]: sql`${columna} + 1`, updatedAt: new Date() },
    });
}

/**
 * Cuenta un mensaje saliente / un pedido de IA. Nunca lanza: un fallo al
 * contar no puede costarle al negocio el mensaje que ya salió.
 */
export async function contarMensaje(organizationId: string): Promise<void> {
  if (!saasEnabled()) return;
  await sumar(organizationId, "mensajes").catch((e) =>
    console.error("[saas] no se pudo contar el mensaje:", e)
  );
}

export async function contarPedidoIa(organizationId: string): Promise<void> {
  if (!saasEnabled()) return;
  await sumar(organizationId, "ia").catch((e) =>
    console.error("[saas] no se pudo contar el pedido de IA:", e)
  );
}

export type Verificacion = { ok: true } | { ok: false; recurso: Recurso; mensaje: string };

/** ¿Cabe uno más de ese recurso? Siempre sí con `SAAS` apagada. */
export async function verificarLimite(organizationId: string, recurso: Recurso): Promise<Verificacion> {
  if (!saasEnabled()) return { ok: true };
  const [plan, uso] = await Promise.all([planDe(organizationId), usoDe(organizationId)]);
  return cabe(plan, uso, recurso)
    ? { ok: true }
    : { ok: false, recurso, mensaje: mensajeDeLimite(recurso, plan[recurso]) };
}

/** ¿Se le despacha al cerebro? Siempre sí con `SAAS` apagada. */
export async function agenteDentroDelPlan(organizationId: string): Promise<boolean> {
  if (!saasEnabled()) return true;
  const [plan, uso] = await Promise.all([planDe(organizationId), usoDe(organizationId)]);
  return agentePuedeContestar(plan, uso);
}

export type EstadoPlan = { plan: Plan; uso: Uso; agotados: Recurso[] };

export async function estadoDelPlan(organizationId: string): Promise<EstadoPlan> {
  const [plan, uso] = await Promise.all([planDe(organizationId), usoDe(organizationId)]);
  return { plan, uso, agotados: agotados(plan, uso) };
}

export async function actualizarPlan(id: string, cambios: Partial<Limites> & { nombre?: string }) {
  await asegurarPlanes();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  for (const r of RECURSOS) if (r in cambios) set[r] = cambios[r];
  if (cambios.nombre) set.nombre = cambios.nombre;
  const filas = await getDb()
    .update(schema.saasPlan)
    .set(set)
    .where(eq(schema.saasPlan.id, id))
    .returning();
  return filas[0] ? aPlan(filas[0]) : null;
}

export async function asignarPlan(organizationId: string, planId: string): Promise<boolean> {
  const planes = await listarPlanes();
  if (!planes.some((p) => p.id === planId)) return false;
  await getDb()
    .insert(schema.saasSuscripcion)
    .values({ organizationId, planId })
    .onConflictDoUpdate({
      target: schema.saasSuscripcion.organizationId,
      set: { planId, updatedAt: new Date() },
    });
  return true;
}

/** Para el panel: todos los negocios con su plan y su uso del mes. */
export async function resumenNegocios() {
  const orgs = await getDb()
    .select({
      id: schema.organization.id,
      nombre: schema.organization.name,
      creado: schema.organization.createdAt,
    })
    .from(schema.organization)
    .orderBy(asc(schema.organization.createdAt));
  return Promise.all(
    orgs.map(async (o) => ({
      id: o.id,
      nombre: o.nombre,
      creado: o.creado.toISOString(),
      ...(await estadoDelPlan(o.id)),
    }))
  );
}
