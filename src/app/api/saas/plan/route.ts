import { withAuth } from "@/lib/api";
import { saasEnabled } from "@/server/saas/flag";
import { estadoDelPlan } from "@/server/saas/planes";

export const dynamic = "force-dynamic";

/** saas-03 — El plan del negocio y su uso del mes. Sin SAAS, 404. */
export const GET = withAuth(async (session) => {
  if (!saasEnabled()) return new Response(null, { status: 404 });
  return Response.json(await estadoDelPlan(session.organizationId));
});
