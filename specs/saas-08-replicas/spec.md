# saas-08 — Varias réplicas sobre la misma base (B4)

**Estado**: implementado · **Bandera**: `MULTI_REPLICA` (apagada por defecto) · **Fecha**: 2026-12-09

## Inventario

| Pieza | Con varias réplicas | Acción |
|---|---|---|
| Despacho al cerebro (`dispatch`) | seguro: lease en Postgres, un despacho vivo por conversación (índice único) | nada |
| Barrido de webhooks (`webhook_event`) | seguro: lease en Postgres; dedup por `wa_message_id` | nada |
| Tiempo real (SSE) | **partía**: el bus era un EventEmitter del proceso | LISTEN/NOTIFY |
| Límites de pedidos | **partía**: cada réplica contaba aparte (`max × réplicas`) | contador en Postgres |
| Corridas del Laboratorio | **partía**: al arrancar, una réplica mataba las corridas de las otras | latido por corrida |
| Adjuntos en disco (`MEDIA_DIR`) | parte si las réplicas no comparten disco | despliegue: volumen compartido o `MEDIA_STORE=bucket` |

## Comportamiento

1. **Tiempo real** (`src/server/events/bus.ts`): cada evento se emite en local
   (como siempre) y, con la bandera, también por `pg_notify('vocero_bus', …)`.
   Las demás réplicas lo reciben por `LISTEN` y lo emiten en su bus; la que lo
   publicó lo ignora (id de instancia). Lo que no cabe en un NOTIFY (~8 KB) va
   a `bus_evento` y el aviso lleva solo el id; un barrido borra lo de más de
   5 min. Si el NOTIFY falla, el catch-up del SSE cubre.
2. **Límites** (`src/server/replicas/limite.ts`, `limitar()`): con la bandera,
   ventana fija en `limite_pedido` (`INSERT … ON CONFLICT … RETURNING n`,
   atómico). Si la base falla, cae a memoria. Excepción consciente: el
   presupuesto de `/api/bot/*` y `/api/brains/*` en `requireBotKey` sigue en
   memoria (es de volumen, no de seguridad, y la función es síncrona y la usan
   todas las rutas del cerebro).
3. **Laboratorio** (`src/server/lab/latido.ts`): la corrida late cada 30 s;
   un barrido (al arrancar y cada minuto, en todas las réplicas) marca
   fallida solo la que lleva más de 2 min sin latir. Siempre activo (también
   arregla las corridas que quedaban `running` para siempre).

## Pruebas

- Unit: `tests/unit/saas-replicas.test.ts`.
- E2E: `scripts/e2e-saas-replicas.mjs` — dos `next dev` (`NEXT_DIST_DIR`)
  sobre la misma base: SSE en R2 recibe lo que entra por R1; 8 clientes
  repartidos y cada webhook repetido en las dos réplicas → 8 entrantes y 8
  respuestas, una por conversación; el login fallido se cuenta entre
  réplicas. 10/10 con la bandera; sin ella 8/10 (falla el tiempo real y el
  límite), lo que prueba que el guion mide lo que dice.

## Activación en producción (decisión del dueño, 2026-12-10)

En el despliegue del SaaS (Coolify), al pasar a 2+ réplicas:

1. `MULTI_REPLICA=on` en las variables de runtime de todas las réplicas.
2. Adjuntos compartidos: un volumen común montado en `MEDIA_DIR` en todas las
   réplicas, o `MEDIA_STORE=bucket`.
3. El mismo `APP_BASE_URL` (el dominio del balanceador) en todas.
4. Comprobar con `scripts/e2e-saas-replicas.mjs` contra dos réplicas antes de
   abrir tráfico.

Con una sola réplica se deja apagada: no aporta nada y suma un NOTIFY por
evento.

