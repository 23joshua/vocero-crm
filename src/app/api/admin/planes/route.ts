import { conSuperAdmin } from "@/server/saas/admin-http";
import { listarPlanes } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

/** saas-03 — Catálogo de planes (solo super-administrador). */
export const GET = conSuperAdmin(async () => Response.json({ planes: await listarPlanes() }));
