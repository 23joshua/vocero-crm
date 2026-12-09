import { withAuth } from "@/lib/api";
import * as http from "@/server/http/settings-ai";
import { sinAjustesIa } from "@/server/ia-plataforma/guardia";

export const dynamic = "force-dynamic";

export const GET = sinAjustesIa(withAuth(http.GET));
export const PUT = sinAjustesIa(withAuth(http.PUT));
export const DELETE = sinAjustesIa(withAuth(http.DELETE));
