import { POST as handoffDelBot } from "@/app/api/bot/handoff/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/** saas-02 — Pasar a un humano: `/api/bot/handoff` sobre la organización del cerebro. */
export const POST = (req: Request) => comoCerebro(req, () => handoffDelBot(req));
