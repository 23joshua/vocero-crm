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
  type Precios,
  type Recurso,
  type Uso,
} from "@/server/saas/limites";
import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-03 — Planes y uso contra la base. Todo es no-op con `SAAS` apagada:
 * la instalación de un negocio no tiene planes ni límites.
 */

export type Plan = {
  id: string;
  nombre: string;
  porDefecto: boolean;
  orden: number;
  /** saas-05 — Un plan inactivo no se ofrece ni se compra. */
  activo: boolean;
  /** saas-05 — Los productos de Dodo de cada ciclo (null = sin producto). */
  dodoProdutoMensal: string | null;
  dodoProdutoAnual: string | null;
} & Limites &
  Precios;

/** numeric de Postgres → número (o null). Drizzle lo entrega como texto. */
function aNumero(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Número → numeric(10,2) para Postgres. */
function aNumeric(v: number | null): string | null {
  return v === null ? null : v.toFixed(2);
}

function aPlan(f: typeof schema.saasPlan.$inferSelect): Plan {
  return {
    id: f.id,
    nombre: f.nombre,
    porDefecto: f.porDefecto,
    orden: f.orden,
    activo: f.activo,
    mensajesMes: f.mensajesMes,
    usuarios: f.usuarios,
    iaMes: f.iaMes,
    laboratorioMes: f.laboratorioMes,
    precoMensalUsd: aNumero(f.precoMensalUsd),
    precoAnualUsd: aNumero(f.precoAnualUsd),
    dodoProdutoMensal: f.dodoProdutoMensal,
    dodoProdutoAnual: f.dodoProdutoAnual,
  };
}

/**
 * Siembra los planes iniciales si el catálogo está VACÍO (re-ejecutable). Si
 * ya hay planes —también los de una versión anterior, como `plan_prueba`—
 * no se vuelve a sembrar: el catálogo es del super-administrador.
 */
let sembrado = false;
export async function asegurarPlanes(): Promise<void> {
  if (sembrado) return;
  const db = getDb();
  const [hay] = await db.select({ n: count() }).from(schema.saasPlan);
  if (!hay?.n) {
    await db
      .insert(schema.saasPlan)
      .values(
        PLANES_INICIALES.map((p) => ({
          ...p,
          precoMensalUsd: aNumeric(p.precoMensalUsd),
          precoAnualUsd: aNumeric(p.precoAnualUsd),
        }))
      )
      .onConflictDoNothing();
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

/** saas-05 — Lo que midió un pedido de IA, si el proveedor lo informó. */
export type MedidaIa = { tokens?: number; custoUsd?: number | null };

/** Normaliza la medida: enteros no negativos; el costo, en micro-dólares. */
export function medidaEnEnteros(medida?: MedidaIa): { tokens: number; micros: number } {
  const tokens =
    typeof medida?.tokens === "number" && Number.isFinite(medida.tokens) && medida.tokens > 0
      ? Math.round(medida.tokens)
      : 0;
  const custo = medida?.custoUsd;
  const micros =
    typeof custo === "number" && Number.isFinite(custo) && custo > 0 ? Math.round(custo * 1_000_000) : 0;
  return { tokens, micros };
}

async function sumar(organizationId: string, campo: "mensajes" | "ia", medida?: MedidaIa): Promise<void> {
  const columna = schema.saasUso[campo];
  const { tokens, micros } = campo === "ia" ? medidaEnEnteros(medida) : { tokens: 0, micros: 0 };
  await getDb()
    .insert(schema.saasUso)
    .values({
      organizationId,
      periodo: periodoDe(new Date()),
      [campo]: 1,
      tokensIa: tokens,
      custoIaUsdMicros: micros,
    })
    .onConflictDoUpdate({
      target: [schema.saasUso.organizationId, schema.saasUso.periodo],
      set: {
        [campo]: sql`${columna} + 1`,
        ...(tokens ? { tokensIa: sql`${schema.saasUso.tokensIa} + ${tokens}` } : {}),
        ...(micros ? { custoIaUsdMicros: sql`${schema.saasUso.custoIaUsdMicros} + ${micros}` } : {}),
        updatedAt: new Date(),
      },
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

/**
 * Cuenta un pedido de IA y, si vienen, sus tokens y su costo en USD (saas-05:
 * se guardan en micro-dólares). Nunca lanza.
 */
export async function contarPedidoIa(organizationId: string, medida?: MedidaIa): Promise<void> {
  if (!saasEnabled()) return;
  await sumar(organizationId, "ia", medida).catch((e) =>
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

export type CambiosPlan = Partial<Limites> &
  Partial<Precios> & {
    nombre?: string;
    activo?: boolean;
    dodoProdutoMensal?: string | null;
    dodoProdutoAnual?: string | null;
  };

export async function actualizarPlan(id: string, cambios: CambiosPlan) {
  await asegurarPlanes();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  for (const r of RECURSOS) if (r in cambios) set[r] = cambios[r];
  if (cambios.nombre) set.nombre = cambios.nombre;
  if (cambios.activo !== undefined) set.activo = cambios.activo;
  if (cambios.precoMensalUsd !== undefined) set.precoMensalUsd = aNumeric(cambios.precoMensalUsd);
  if (cambios.precoAnualUsd !== undefined) set.precoAnualUsd = aNumeric(cambios.precoAnualUsd);
  // Un producto vacío es «sin producto»: el plan deja de poder comprarse en ese ciclo.
  if (cambios.dodoProdutoMensal !== undefined) set.dodoProdutoMensal = cambios.dodoProdutoMensal || null;
  if (cambios.dodoProdutoAnual !== undefined) set.dodoProdutoAnual = cambios.dodoProdutoAnual || null;
  const filas = await getDb()
    .update(schema.saasPlan)
    .set(set)
    .where(eq(schema.saasPlan.id, id))
    .returning();
  return filas[0] ? aPlan(filas[0]) : null;
}

/**
 * Pone un plan a mano (super-administrador). Desliga la suscripción de Dodo:
 * desde ahora el plan es decisión del admin, y un evento posterior de esa
 * suscripción no lo pisa al restringir.
 */
export async function asignarPlan(organizationId: string, planId: string): Promise<boolean> {
  const planes = await listarPlanes();
  if (!planes.some((p) => p.id === planId)) return false;
  await getDb()
    .insert(schema.saasSuscripcion)
    .values({ organizationId, planId, dodoSuscripcionId: null })
    .onConflictDoUpdate({
      target: schema.saasSuscripcion.organizationId,
      set: { planId, dodoSuscripcionId: null, updatedAt: new Date() },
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
