import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { conSuperAdmin } from "@/server/saas/admin-http";
import { asignarPlan } from "@/server/saas/planes";
import { getDb, schema } from "@/lib/db";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const cuerpo = z.object({ planId: z.string().min(1).max(64) });

/** saas-03 — Cambia el plan de un negocio. */
export const PUT = conSuperAdmin(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, cuerpo);
    if (!body.ok) return body.response;
    const [org] = await getDb()
      .select({ id: schema.organization.id })
      .from(schema.organization)
      .where(eq(schema.organization.id, id))
      .limit(1);
    if (!org) return apiError(404, "not_found", "Ese negocio no existe");
    if (!(await asignarPlan(org.id, body.data.planId))) {
      return apiError(422, "plan_invalido", "Ese plan no existe");
    }
    return Response.json({ ok: true });
  }
);
