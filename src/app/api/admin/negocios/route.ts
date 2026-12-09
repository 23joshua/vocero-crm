import { conSuperAdmin } from "@/server/saas/admin-http";
import { resumenNegocios } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

/** saas-03 — Todos los negocios con su plan y su uso del mes. */
export const GET = conSuperAdmin(async () => Response.json({ negocios: await resumenNegocios() }));
