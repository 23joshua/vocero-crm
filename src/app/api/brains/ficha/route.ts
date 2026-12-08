import { PUT as fichaDelBot } from "@/app/api/bot/ficha/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/** saas-02 — Guardar la ficha del lead: `/api/bot/ficha` sobre la organización del cerebro. */
export const PUT = (req: Request) => comoCerebro(req, () => fichaDelBot(req));
