import { GET as adjuntoDelBot } from "@/app/api/bot/media/[mediaId]/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/** saas-02 — Descargar un adjunto entrante: `/api/bot/media/{id}` sobre la organización del cerebro. */
export const GET = (req: Request, ctx: { params: Promise<{ mediaId: string }> }) =>
  comoCerebro(req, () => adjuntoDelBot(req, ctx));
