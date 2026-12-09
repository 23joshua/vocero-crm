import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { conSuperAdmin } from "@/server/saas/admin-http";
import { actualizarPlan } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

const limite = z.number().int().min(0).max(100_000_000).nullable();
/** saas-05 — Precio en USD con hasta 2 decimales; `null` = «por definir». */
const precio = z
  .number()
  .positive()
  .max(1_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "máximo 2 decimales")
  .nullable();
/** saas-05 — ID de producto de Dodo; vacío o null = sin producto. */
const producto = z
  .string()
  .trim()
  .max(128)
  .regex(/^[A-Za-z0-9_-]*$/, "solo letras, números, _ y -")
  .nullable();
const cambios = z
  .object({
    nombre: z.string().trim().min(1).max(60),
    mensajesMes: limite,
    usuarios: limite,
    iaMes: limite,
    laboratorioMes: limite,
    precoMensalUsd: precio,
    precoAnualUsd: precio,
    dodoProdutoMensal: producto,
    dodoProdutoAnual: producto,
    activo: z.boolean(),
  })
  .partial();

/**
 * saas-03 — Cambia el nombre o los límites de un plan. `null` = sin límite.
 * saas-05 — También los precios en USD, los productos de Dodo y si está activo.
 */
export const PUT = conSuperAdmin(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    const body = await parseBody(req, cambios);
    if (!body.ok) return body.response;
    const plan = await actualizarPlan(id, body.data);
    return plan ? Response.json({ plan }) : apiError(404, "not_found", "Ese plan no existe");
  }
);
