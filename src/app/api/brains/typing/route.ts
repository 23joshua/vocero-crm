import { POST as escribiendoDelBot } from "@/app/api/bot/typing/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/** saas-02 — Leído + «escribiendo…»: `/api/bot/typing` sobre la organización del cerebro. */
export const POST = (req: Request) => comoCerebro(req, () => escribiendoDelBot(req));
