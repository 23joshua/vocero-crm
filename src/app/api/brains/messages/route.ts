import { POST as responderDelBot } from "@/app/api/bot/messages/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/** saas-02 — Responder: `/api/bot/messages` sobre la organización del cerebro. */
export const POST = (req: Request) => comoCerebro(req, () => responderDelBot(req));
