# saas-03 — Planes, límites y panel del super-administrador

Spec ligera (Principio VI). Es del fork `23joshua/vocero-crm`, rama `saas`;
no viene del proyecto original. Depende de [saas-01](../saas-01-base/spec.md)
y [saas-02](../saas-02-brains/spec.md). Todo es no-op con `SAAS` apagada.

## Decisiones del dueño (2026-12-08)

1. **La IA la paga cada negocio**: pone su llave en Ajustes → IA. En el SaaS
   las variables `OPENROUTER_*` no se prestan a ningún negocio
   (`envAiProvider()` devuelve null).
2. **Límites editables en el panel**, sin deploy. Los planes iniciales
   (Prueba, Básico, Pro) llevan valores PROVISIONALES. Sin precios: llegan
   con el proveedor de pagos.
3. **Al pasarse se para solo lo que cuesta**: el agente deja de contestar
   (la conversación queda para el equipo), y no se corre el Laboratorio ni se
   crean cuentas. Lo que entra sigue entrando y el equipo sigue contestando a
   mano.

## Límites (por mes UTC; `null` = sin límite)

| Recurso | Cómo se cuenta | Al llegar al tope |
|---|---|---|
| `mensajesMes` | Salientes no fallidos (`persistOutbound`), en `saas_uso` | No se despacha al cerebro |
| `iaMes` | Pedidos de IA contestados por el proveedor (`pensarPorElCerebro`), en `saas_uso` | No se despacha; el proxy responde 402 `limite_plano` |
| `usuarios` | Filas de `member` | `POST /api/settings/team` → 409 `limite_plano` |
| `laboratorioMes` | `agent_test_run` del mes | `POST /api/lab/runs` → 409 `limite_plano` |

No se marca traspaso al agotar: al cambiar de plan (o al empezar el mes) lo
siguiente que entre vuelve al agente.

## Datos

`saas_plan` (catálogo global, sin `organization_id`, como `user`),
`saas_suscripcion` (plan de cada negocio; sin fila, el por defecto) y
`saas_uso` (contadores por negocio y mes). Migración `0033_saas_planes`. Los
planes iniciales se siembran al primer uso (re-ejecutable).

## Superficies

- `GET /api/saas/plan` — plan y uso del negocio. Ajustes → Plan.
- Franja arriba (`data-aviso-plan`) solo cuando el agente se paró.
- Panel `/admin` y `/api/admin/{planes,planes/:id,negocios,negocios/:id}`
  solo para los correos de `SAAS_ADMINS`; para cualquier otro, 404.

## Límites conocidos

- Los contadores empiezan a contar al desplegar esta versión.
- Un turno ya despachado puede pasarse un poco del tope (se comprueba al
  despachar y en cada pedido de IA, no en cada mensaje del cerebro).
- `resumenNegocios` hace varias consultas por negocio: basta para decenas;
  para cientos hará falta agregarlas (B4).
- Cambiar de plan lo hace el super-administrador; el negocio aún no puede
  elegirlo ni pagarlo (falta el proveedor de pagos).

## Verificación

- Unit: `tests/unit/saas-planes.test.ts`.
- E2E: `pnpm test:e2e:saas-planes` (`scripts/e2e-saas-planes.mjs`) con el Nea
  2.0.2 real: límite de mensajes alcanzado → el agente no contesta, el
  entrante no se pierde, la franja aparece, el envío manual funciona, cuenta
  y Laboratorio dan 409; cambio a Pro → todo vuelve.
