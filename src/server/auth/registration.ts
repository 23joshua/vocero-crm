import { count } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { saasEnabled } from "@/server/saas/flag";

/**
 * Registro público cerrado tras la primera organización (FR-060), salvo la
 * variable de escape ALLOW_SIGNUP=true. Las cuentas de equipo las crea el
 * propietario (bypass interno del gate).
 *
 * saas-01 — En el SaaS el registro está siempre abierto: cada alta pública es
 * un negocio nuevo con su propia organización (`onUserCreated`).
 */
export async function isPublicSignupAllowed(): Promise<boolean> {
  if (saasEnabled()) return true;
  if (process.env.ALLOW_SIGNUP === "true") return true;
  const db = getDb();
  const rows = await db.select({ n: count() }).from(schema.organization);
  return (rows[0]?.n ?? 0) === 0;
}
