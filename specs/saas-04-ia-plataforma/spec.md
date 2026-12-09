# saas-04 — IA de la plataforma

**Estado**: implementado · **Bandera**: `SAAS=on` · **Fecha**: 2026-12-09

## Por qué

Decisión del dueño (2026-12-09): en el SaaS el agente tiene que quedar listo sin
que el negocio pegue una llave de API. Revierte la regla de saas-03 («cada
negocio pone la suya»).

## Comportamiento

1. Con `SAAS=on`, todo negocio piensa con `OPENROUTER_*` del despliegue
   (`resolveAiProvider` no lee `ai_credential` por organización).
2. Ajustes → IA no existe: la página da `notFound()`, `/api/settings/ai*`
   responde 404 (`sinAjustesIa`), el enlace «IA» desaparece y la sección vacía
   no se pinta.
3. La guía de inicio no pide «Vincula tu proveedor de IA» ni «Conecta tu
   agente» (el Nea es compartido). La franja de IA (`avisoIaDe`) no se muestra:
   si la llave falla, es asunto del operador.
4. Cada pedido de IA que el proveedor contesta (proxy `/api/bot/llm` del
   cerebro, y `chatJson` del Laboratorio y el juez) se cuenta en `saas_uso`
   con sus tokens y su costo (`usage.total_tokens`, `usage.cost` de
   OpenRouter; otros proveedores pueden no mandar `cost`: entonces solo
   tokens). `medirRespuestaIa` nunca lanza.
5. Sin `SAAS`, nada cambia: Ajustes → IA y el respaldo del entorno siguen igual.

## Pruebas

- Unit: `tests/unit/saas-ia-plataforma.test.ts`, `saas-planes.test.ts`.
- E2E: `scripts/e2e-saas-planes.mjs` (Ajustes → IA 404, guía sin pasos de IA,
  tokens y costo medidos con el `usage` del ai-mock) y
  `scripts/e2e-saas-brains.mjs` (el agente contesta sin llave por negocio).
