# saas-06 — WhatsApp de todos los negocios con una sola app de Meta

**Estado**: implementado · **Fecha**: 2026-12-09 · **Depende de**: Tech Provider en Meta (A2) para producción

## Lo que ya existía (verificado)

- El webhook único `/api/webhooks/wa/{token}` resuelve la organización por
  `metadata.phone_number_id` (y por WABA en eventos de plantillas):
  `src/server/webhooks/organizacion.ts`. Probado con dos negocios en
  `scripts/e2e-saas-brains.mjs`.
- «Conectar con Meta» (Embedded Signup v4, spec 066) usa `META_APP_ID`,
  `META_EMBEDDED_CONFIG_ID` y `META_APP_SECRET` del despliegue: en el SaaS es la
  app de la plataforma, y el token que queda guardado (cifrado) es el del
  negocio.

## Lo que faltaba

`meta_credentials.phone_number_id` es único (el webhook enruta por él). Si un
segundo negocio conectaba un número que ya era de otro, el insert reventaba
con 500. Ahora:

1. Conexión manual (`PUT /api/settings/whatsapp`) y Embedded Signup responden
   **409 `numero_en_uso`** con un mensaje claro, sin guardar ni registrar
   webhook.
2. En el Embedded Signup el chequeo va ANTES de `/register`, para no cambiarle
   el PIN a un número ajeno.
3. El chequeo corre solo DESPUÉS de que Meta aceptó el token/código de ese
   número: quien no tiene acceso al número no puede averiguar si es cliente.

## Pruebas

- Unit: `embedded-signup.test.ts`, `whatsapp-save-webhook.test.ts`.
- E2E: `scripts/e2e-saas-brains.mjs` paso 6 (B intenta conectar el número de
  A → 409; A conserva su número y B el suyo).

## Pendiente fuera del código

Aprobación de Tech Provider (A2) y, en el panel de Meta, el webhook de la app
apuntando a `https://<dominio>/api/webhooks/wa/<META_WEBHOOK_VERIFY_TOKEN>`.
