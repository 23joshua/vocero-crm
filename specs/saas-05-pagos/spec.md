# saas-05 — Cobro de los planes con Dodo Payments

Spec ligera (Principio VI). Es del fork `23joshua/vocero-crm`, rama `saas`;
no viene del proyecto original. Depende de [saas-03](../saas-03-planes/spec.md).
Todo es no-op con `SAAS` apagada.

## Decisiones del dueño (2026-12-09)

1. Los planes se cobran en **USD** con **Dodo Payments**.
2. Planes y pantallas del plan en **portugués**: Teste (gratis, por defecto),
   Essencial, Crescimento y Escala. Límites provisionales, editables en `/admin`.
3. **Los precios no se inventan**: `null` («Preço por definir») hasta que el
   super-administrador pone, por plan, el precio mensual y anual en USD y el
   producto de Dodo de cada ciclo.

## Conector opcional (ADR-001)

Activo solo con `SAAS=on` + `DODO_API_KEY` + `DODO_WEBHOOK_SECRET`
(`DODO_ENVIRONMENT=test_mode|live_mode`, por defecto `test_mode`). Si no,
`/api/saas/checkout` y `/api/webhooks/dodo` dan 404 y Ajustes → Plano no ofrece
«Assinar». Un fallo de Dodo nunca toca el núcleo: el negocio sigue en su plan.

## Flujo

1. Ajustes → Plano: el owner elige plan y ciclo → `POST /api/saas/checkout`
   (solo planes activos, no por defecto, con precio y producto en ese ciclo;
   si el precio que Dodo tiene para el producto es otro, 409) → URL de Dodo
   con metadata `organization_id`, `plan_id`, `ciclo`.
2. Vuelta a `/settings/plan?checkout=ok`: «Pagamento em confirmação» hasta que
   llega el webhook.
3. `POST /api/webhooks/dodo` (Standard Webhooks, tolerancia 300 s, idempotente
   por `webhook-id` en `billing_webhook_evento`):
   - `subscription.active/renewed` → el negocio pasa al plan (`saas_suscripcion`
     con `dodo_suscripcion_id`);
   - `on_hold/cancelled/expired/failed/paused` → vuelve al por defecto, solo si
     ESA suscripción sostiene su plan;
   - `plan_changed/updated` → solo registran estado y periodo.
   El estado y el fin del periodo quedan en `billing_suscripcion`.

Migración `0034_saas_pagos_dodo` (también `tokens_ia` y `custo_ia_usd_micros`
en `saas_uso`).

## Límites conocidos

- «Mudar de plano» abre una suscripción nueva; la anterior hay que cancelarla
  en Dodo (no hay aún cambio de plan por la API de Dodo).
- No confirmado contra la documentación de Dodo: que la metadata del checkout
  llegue en `data.metadata` de los eventos `subscription.*`, el campo exacto del
  fin del periodo (`next_billing_date` → `current_period_end` → `period_end`) y
  la forma del precio de un producto de suscripción.

## Verificación

- Unit: `tests/unit/saas-pagos.test.ts`, `tests/unit/saas-planes.test.ts`.
- E2E: `pnpm test:e2e:saas-pagamentos` (`scripts/e2e-saas-pagamentos.mjs`)
  contra el mock `src/app/api/dev/dodo-mock/**` (`DODO_BASE_URL`).
