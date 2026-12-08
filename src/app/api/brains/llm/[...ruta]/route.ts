import { POST as pensarDelBot } from "@/app/api/bot/llm/[...ruta]/route";
import { comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";
// Un modelo puede tardar en contestar: el default cortaría un turno sano.
export const maxDuration = 300;

/**
 * saas-02 — `POST /api/brains/llm/{ruta}`: el CRM piensa por el cerebro
 * compartido con la llave de Ajustes → IA de ESA organización. Es el
 * `base_url` del SDK de OpenAI de Nea (`/api/brains/llm`).
 */
export const POST = (req: Request, ctx: { params: Promise<{ ruta: string[] }> }) =>
  comoCerebro(req, () => pensarDelBot(req, ctx));
