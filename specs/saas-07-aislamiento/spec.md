# saas-07 — Auditoría de aislamiento entre negocios (B6)

**Estado**: implementado · **Fecha**: 2026-12-09

## Auditoría

Se recorrieron todas las consultas `select/update/delete` de `src/` (Drizzle y
SQL a mano). 63 no llevaban `scoped()`/`organizationId` a la vista; se
revisaron una por una:

- **Correctas** (39 pares archivo|tabla, listados en
  `tests/unit/aislamiento-negocios.test.ts` con sus razones): updates por id de
  registros ya leídos con filtro de negocio; filtros en variables (`alcance`,
  `deLaOrg`, `clave`); resolución del negocio por un id global (webhooks,
  llaves de API, credenciales de canal); tareas de fondo que recorren todos los
  negocios a propósito; tablas globales.
- **Fuga real (corregida)**: `seedDemo` limpiaba los contactos demo buscando
  solo por teléfono, en TODAS las organizaciones. Cargar la demo en un negocio
  borraba contactos, conversaciones, mensajes y leads demo de los demás
  (probado: 8 contactos, 8 conversaciones, 31 mensajes y 8 leads perdidos).
  Ahora la limpieza va con `scoped()`.
- **Fuera de las consultas**: el tiempo real (SSE) publica por organización
  (`server/events/bus.ts`); los adjuntos se sirven con `scoped()`;
  `resolveInstanceOrg` falla cerrado en el SaaS.
- **Menor, sin fuga**: enviar a una conversación ajena responde 422
  `meta_error` «Conversación no encontrada» en lugar de 404.

## Guardianes

1. `tests/unit/aislamiento-negocios.test.ts`: falla si aparece una consulta
   sin negocio en un par archivo|tabla no revisado (y si la lista guarda pares
   que ya no existen).
2. `scripts/e2e-saas-isolamento.mjs` (`test:e2e:saas-isolamento`): dos
   negocios con demo; B no ve en sus listas ni alcanza por id (18 rutas, con
   cuerpos válidos) nada de A, y los datos de A quedan intactos.

## Propuesta: Row-Level Security (no implementada)

Segunda barrera en Postgres, por si un día una consulta escapa a `scoped()`:

1. Un rol de aplicación sin `BYPASSRLS`; las migraciones con otro rol.
2. `ALTER TABLE … ENABLE ROW LEVEL SECURITY` y una política
   `USING (organization_id = current_setting('app.org', true))` en cada tabla
   de dominio.
3. Cada petición con sesión abre una transacción con
   `SET LOCAL app.org = <org>`; las tareas de fondo y los webhooks (que
   recorren o resuelven negocios) usan un rol aparte con `BYPASSRLS`.

Costo: envolver cada petición en transacción (hoy no lo están) y separar
roles en el despliegue. Riesgo: tocar todo el acceso a datos de una vez.
Recomendación: hacerlo cuando haya más de un desarrollador o antes de abrir el
registro al público, con el guardián y el e2e de aquí como red.
