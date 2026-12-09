import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { conSuperAdmin } from "@/server/saas/admin-http";
import { actualizarPlan } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

const limite = z.number().int().min(0).max(100_000_000).nullable();
const cambios = z
  .object({
    nombre: z.string().trim().min(1).max(60),
    mensajesMes: limite,
    usuarios: limite,
    iaMes: limite,
    laboratorioMes: limite,
  })
  .partial();

/** saas-03 — Cambia el nombre o los límites de un plan. `null` = sin límite. */
export const PUT = conSuperAdmin(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, cambios);
    if (!body.ok) return body.response;
    const plan = await actualizarPlan(id, body.data);
    return plan ? Response.json({ plan }) : apiError(404, "not_found", "Ese plan no existe");
  }
);
