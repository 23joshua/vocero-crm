import { GET as contextoDelBot } from "@/app/api/bot/context/route";
import { GET as perfilDelBot } from "@/app/api/bot/profile/route";
import { armarContextoCerebro, comoCerebro } from "@/server/brains/puerta";

export const dynamic = "force-dynamic";

/**
 * saas-02 — `GET /api/brains/context?conversationId=…`: el contexto de
 * `/api/bot/context` con el perfil dentro (`agent`, `knowledge`) y la IA por
 * `/api/brains/llm`. Solo por conversación: el cerebro compartido no busca
 * personas por teléfono. Ver `src/server/brains/puerta.ts`.
 */
export const GET = (req: Request) =>
  comoCerebro(req, async () => {
    if (!new URL(req.url).searchParams.get("conversationId")) {
      return Response.json(
        { error: { code: "invalid", message: "Falta conversationId" } },
        { status: 422 }
      );
    }
    const contexto = await contextoDelBot(req);
    if (contexto.status !== 200) return contexto;
    const perfil = await perfilDelBot(req);
    return Response.json(
      armarContextoCerebro(await contexto.json(), perfil.status === 200 ? await perfil.json() : null)
    );
  });
