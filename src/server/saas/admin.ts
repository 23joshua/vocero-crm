import { saasEnabled } from "@/server/saas/flag";

/**
 * saas-03 — Quién es super-administrador: los correos de `SAAS_ADMINS`
 * (separados por coma). Sin la bandera SAAS no hay nadie: el panel no existe.
 */
export function correosAdmin(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set(
    (env.SAAS_ADMINS ?? "")
      .split(",")
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function esSuperAdmin(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!saasEnabled(env) || !email) return false;
  return correosAdmin(env).has(email.trim().toLowerCase());
}
