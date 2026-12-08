import { count, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { HORAS_REACTIVACION_NUEVAS } from "@/server/inbox/reactivacion";
import { saasEnabled } from "@/server/saas/flag";

/** Etapas sembradas del pipeline (US2). */
const SEED_STAGES: { name: string; kind: "open" | "won" | "lost" }[] = [
  { name: "Nuevo", kind: "open" },
  { name: "En conversación", kind: "open" },
  { name: "Interesado", kind: "open" },
  { name: "Cliente", kind: "won" },
  { name: "Perdido", kind: "lost" },
];

/**
 * Primer registro de la instancia: crea la organización, deja al usuario como
 * propietario y siembra pipeline + perfil del agente.
 *
 * Solo actúa si NO existe ninguna organización (las cuentas de equipo las crea
 * el propietario y reciben su membresía explícita). Un advisory lock evita que
 * dos registros simultáneos en instancia vacía creen dos organizaciones.
 *
 * saas-01 — En el SaaS cada alta PÚBLICA crea su propia organización; un alta
 * interna (cuenta de equipo creada por el propietario) no crea ninguna: su
 * membresía la pone quien la creó. Ver `decidirAlta`.
 */
export type Alta = "primera_de_la_instancia" | "negocio_nuevo" | "ninguna";

/** Pura: qué organización crea un alta, según el modo y quién la hace. */
export function decidirAlta(opts: { saas: boolean; interna: boolean }): Alta {
  if (!opts.saas) return "primera_de_la_instancia";
  return opts.interna ? "ninguna" : "negocio_nuevo";
}

export async function onUserCreated(
  userId: string,
  userName: string,
  opts: { interna?: boolean } = {}
) {
  const alta = decidirAlta({ saas: saasEnabled(), interna: opts.interna === true });
  if (alta === "ninguna") return;

  const db = getDb();
  await db.transaction(async (tx) => {
    if (alta === "primera_de_la_instancia") {
      // Lock transaccional de "primer arranque" (clave arbitraria fija):
      // dos registros simultáneos en instancia vacía → solo uno crea la org.
      await tx.execute(sql`select pg_advisory_xact_lock(874201)`);
      const [orgs] = await tx
        .select({ n: count() })
        .from(schema.organization);
      if ((orgs?.n ?? 0) > 0) return;
    }

    const orgId = newId("organization");
    await tx.insert(schema.organization).values({
      id: orgId,
      name: userName ? `Negocio de ${userName}` : "Mi negocio",
      // `slug` es UNIQUE: la instancia de un negocio usa el de siempre; en el
      // SaaS, el id (Nea acepta el id como slug cuando no hay otro).
      slug: alta === "negocio_nuevo" ? orgId : "principal",
    });
    await tx.insert(schema.member).values({
      id: newId("member"),
      organizationId: orgId,
      userId,
      role: "owner",
    });
    await tx.insert(schema.pipelineStage).values(
      SEED_STAGES.map((s, i) => ({
        id: newId("stage"),
        organizationId: orgId,
        name: s.name,
        position: i,
        kind: s.kind,
      }))
    );
    await tx.insert(schema.agentProfile).values({
      id: newId("agentProfile"),
      organizationId: orgId,
      // 076: un negocio NUEVO nace con la IA que vuelve sola a las 24 h sin
      // respuesta del equipo; el de una instalación que actualiza, en «nunca».
      reactivateAfterHours: HORAS_REACTIVACION_NUEVAS,
    });
  });
}

/** Organización activa de un usuario (su primera membresía). */
export async function resolveActiveOrganizationId(
  userId: string
): Promise<string | null> {
  return (await resolveMembership(userId))?.organizationId ?? null;
}

export async function resolveMembership(
  userId: string
): Promise<{ organizationId: string; role: string } | null> {
  const db = getDb();
  const rows = await db
    .select({
      organizationId: schema.member.organizationId,
      role: schema.member.role,
    })
    .from(schema.member)
    .where(eq(schema.member.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}
