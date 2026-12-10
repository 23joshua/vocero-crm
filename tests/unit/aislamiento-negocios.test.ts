import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * saas-07 (B6) — Guardián del aislamiento entre negocios.
 *
 * Toda consulta (select/update/delete) a una tabla de dominio tiene que
 * llevar el negocio: `scoped(...)` u `organizationId` a la vista. Este test
 * recorre `src/` y falla si aparece una que no, en un par archivo|tabla que
 * nadie revisó.
 *
 * Los pares de abajo se revisaron uno por uno el 2026-12-09 (auditoría B6) y
 * son correctos por una de estas razones:
 * - se actualiza por id un registro que YA se leyó filtrado por negocio;
 * - el filtro vive en una variable (`alcance`, `deLaOrg`, `clave`);
 * - resuelven a qué negocio va algo por un id global (webhooks, llaves de
 *   API, credenciales de canal, la organización del cerebro);
 * - tareas de fondo que recorren todos los negocios a propósito (despacho,
 *   barrido de webhooks, reinicio del Laboratorio, doctor);
 * - tablas globales (organization, user, saas_plan, billing_webhook_evento).
 *
 * Si este test falla: filtra la consulta por negocio. Solo si de verdad es
 * global, revísala y agrega el par aquí con su razón en el commit.
 */
const REVISADOS = new Set([
  "src/app/api/admin/negocios/[id]/route.ts|organization",
  "src/app/api/bot/reset/route.ts|conversation",
  "src/app/api/lab/runs/[id]/route.ts|agentTestCase",
  "src/server/agenda/service.ts|booking",
  "src/server/api-v1/handler.ts|apiKey",
  "src/server/api-v1/llaves.ts|apiKey",
  "src/server/attribution/conversions.ts|conversionEvent",
  "src/server/auth/on-signup.ts|organization",
  "src/server/auth/registration.ts|organization",
  "src/server/billing/webhook.ts|billingWebhookEvento",
  "src/server/bot/auth.ts|organization",
  "src/server/bot/ficha.ts|contact",
  "src/server/brains/puerta.ts|organization",
  // saas-08: barrido de eventos viejos del bus entre réplicas (todos los negocios).
  "src/server/events/bus.ts|busEvento",
  // saas-08: tabla global de límites de pedidos (llaves de IP/llave/negocio).
  "src/server/replicas/limite.ts|limitePedido",
  "src/server/dispatch/estado.ts|dispatch",
  "src/server/dispatch/outbox.ts|dispatch",
  "src/server/doctor/checks.ts|organization",
  "src/server/inbox/eliminar.ts|adAttribution",
  "src/server/inbox/eliminar.ts|message",
  "src/server/inbox/ingest.ts|conversation",
  "src/server/inbox/send.ts|mediaAsset",
  "src/server/instagram/credentials.ts|instagramCredentials",
  "src/server/lab/runner.ts|contact",
  "src/server/lab/runner.ts|conversation",
  "src/server/lab/runner.ts|dispatch",
  "src/server/messenger/credentials.ts|messengerCredentials",
  "src/server/oauth/puerta.ts|organization",
  "src/server/oauth/servidor.ts|oauthGrant",
  "src/server/saas/admin-http.ts|user",
  "src/server/saas/planes.ts|organization",
  "src/server/saas/planes.ts|saasPlan",
  "src/server/seed/demo.ts|conversation",
  "src/server/webhooks/eventos.ts|webhookEvent",
  "src/server/whatsapp/credentials.ts|metaCredentials",
  "src/server/whatsapp/media.ts|mediaAsset",
  "src/server/whatsapp/templates.ts|template",
  "src/server/zernio/conexiones.ts|instagramCredentials",
  "src/server/zernio/conexiones.ts|messengerCredentials",
  "src/server/zernio/conexiones.ts|tiktokCredentials",
]);

const PATRON = /\.(from|update|delete)\(\s*schema\.(\w+)/;

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return archivos(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

function consultasSinNegocio(raiz = "src"): string[] {
  const pares = new Set<string>();
  for (const archivo of archivos(raiz)) {
    const lineas = readFileSync(archivo, "utf8").split(/\r?\n/);
    lineas.forEach((linea, i) => {
      const m = PATRON.exec(linea);
      if (!m) return;
      const ventana = lineas.slice(Math.max(0, i - 3), i + 14).join(" ");
      if (ventana.includes("scoped(") || ventana.includes("organizationId")) return;
      pares.add(`${archivo.replaceAll("\\", "/")}|${m[2]}`);
    });
  }
  return [...pares].sort();
}

describe("aislamiento entre negocios (B6)", () => {
  it("ninguna consulta nueva sin negocio fuera de las revisadas", () => {
    const nuevas = consultasSinNegocio().filter((p) => !REVISADOS.has(p));
    expect(nuevas, "consultas sin scoped()/organizationId: fíltralas por negocio").toEqual([]);
  });

  it("la lista de revisadas no guarda pares que ya no existen", () => {
    const actuales = new Set(consultasSinNegocio());
    expect([...REVISADOS].filter((p) => !actuales.has(p))).toEqual([]);
  });
});
