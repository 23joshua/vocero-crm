# saas-02 — `/api/brains/*`: un cerebro compartido para todos los negocios

Spec ligera (Principio VI). Es del fork `23joshua/vocero-crm`, rama `saas`;
no viene del proyecto original. Depende de [saas-01](../saas-01-base/spec.md).

## Por qué

En el SaaS, `/api/bot/*` está en 404 (saas-01): actúa sobre «la única
organización». El cerebro compartido —UN Nea en modo multi-organización
(`VOCERO_MODE=cloud`, `CRM_ORGANIZATION` vacía, `CRM_BRAIN_SECRET`)— necesita
una superficie donde cada llamada diga y pruebe por qué negocio habla.

## Contrato (Nea 2.0.2, `app/crm_brains.py` y `app/multiorg.py`)

```
Authorization: Bearer <base64url_sin_relleno(HMAC-SHA256(secreto, "vocero:cerebro:v1:" + organization.id))>
X-Vocero-Organization: <slug de la organización (o su id)>
```

- `secreto` = `BRAIN_DEPLOYMENT_SECRET` del CRM = `CRM_BRAIN_SECRET` del Nea.
- La cabecera dice de quién se habla; la credencial prueba que se puede hablar
  por ESA organización. Credencial de A con cabecera de B: 401.
- Sin `SAAS=on` o sin secreto (≥ 32): toda la superficie es 404.
- Fallos de autenticación: 401, y 429 tras 30/min por IP.
- Presupuesto del cerebro autenticado: 1200/min POR organización.

| Ruta | Hace lo mismo que |
|---|---|
| `GET /api/brains/context?conversationId=` | `/api/bot/context` + `/api/bot/profile`, con el perfil dentro (`agent`, `knowledge`) y `llm: {path: "/api/brains/llm", model}` |
| `POST /api/brains/messages` | `/api/bot/messages` |
| `POST /api/brains/handoff` | `/api/bot/handoff` |
| `POST /api/brains/typing` | `/api/bot/typing` |
| `PUT /api/brains/ficha` | `/api/bot/ficha` |
| `GET /api/brains/media/{mediaId}` | `/api/bot/media/{mediaId}` |
| `POST /api/brains/llm/*` | `/api/bot/llm/*` (llave de Ajustes → IA del negocio) |
| `GET /api/brains/agenda/slots` | 404 vacío: Nea lo lee como «agenda apagada» |

## Cómo está hecho

`src/server/brains/puerta.ts` verifica la credencial y abre un **alcance**
(`comoCerebroDe`, AsyncLocalStorage en `src/server/bot/auth.ts`). Dentro del
alcance, los handlers de `/api/bot/*` corren sin cambios: `requireBotKey` deja
pasar y `resolveInstanceOrg()` devuelve la organización del alcance. Así no se
copia la lógica de `/api/bot/*` y lo que cambie upstream llega solo. Fuera del
alcance nada cambia: `/api/bot/*` sigue en 404 en el SaaS.

## Límites conocidos

- **Nea fuerza `profile.cloud = True`** en modo multi-organización: su prompt
  pasa a orientarse a agendar, sin la calificación comercial del modo
  self-hosted. Es comportamiento del Nea, no del CRM.
- Agenda, cambio de etapa y OAuth del cerebro no existen en esta superficie.
- La tarjeta «Quién responde» marca al cerebro como visto en cualquier
  llamada autenticada (huella global, no por organización).

## Verificación

- Unit: `tests/unit/saas-brains.test.ts` (credencial, contexto, alcances
  concurrentes sin mezclarse, 401/404).
- E2E: `pnpm test:e2e:saas-brains` (`scripts/e2e-saas-brains.mjs`) con un Nea
  2.0.2 real multi-organización: dos negocios, la misma persona les escribe,
  cada uno recibe SU respuesta por SU número; `/api/bot/*` en 404; credencial
  cruzada 401, conversación ajena 404, sin cabecera 401.
