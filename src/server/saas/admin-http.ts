import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getSessionOrNull } from "@/lib/auth/session";
import { esSuperAdmin } from "@/server/saas/admin";

/**
 * saas-03 — ¿La sesión es de un super-administrador? Devuelve su correo, o
 * null. Para quien no lo es, el panel y su API NO existen (404): no se revela
 * que hay algo detrás.
 */
export async function superAdminActual(): Promise<string | null> {
  const sesion = await getSessionOrNull();
  if (!sesion) return null;
  const [u] = await getDb()
    .select({ email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, sesion.userId))
    .limit(1);
  return esSuperAdmin(u?.email) ? (u?.email ?? null) : null;
}

export function noExiste(): Response {
  return new Response(null, { status: 404 });
}

/** Envuelve un handler del panel: 404 para cualquiera que no sea admin. */
export function conSuperAdmin<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    if (!(await superAdminActual())) return noExiste();
    try {
      return await handler(...args);
    } catch (err) {
      console.error("[admin] error no controlado:", err);
      return Response.json({ error: { code: "internal", message: "Error interno" } }, { status: 500 });
    }
  };
}
