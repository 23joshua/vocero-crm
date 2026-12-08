# saas-01 — Base del SaaS: varios negocios en una instancia

Spec ligera (Principio VI): comportamiento nuevo detrás de bandera, sin cambios
en el modelo de datos ni en `/api/bot/*`. Es del fork `23joshua/vocero-crm`,
rama `saas`; no viene del proyecto original.

## Por qué

Vocero es «una instancia = un negocio». Los datos ya están separados por
`organization_id` y toda consulta pasa por `scoped()`, pero varias piezas
suponen que la base tiene UNA organización: el registro se cierra tras la
primera, `resolveInstanceOrg()` toma la primera fila, `/api/bot/*` actúa sobre
ella y el login enseña su marca. Con varios negocios, cada una de esas piezas
escribiría o mostraría lo de otro.

El cerebro compartido será Nea en modo multi-organización (`VOCERO_MODE=cloud`
y `CRM_ORGANIZATION` vacía), que verifica el despacho con un secreto de
despliegue y deriva de él la credencial de cada organización.

## Qué cambia con `SAAS=on`

| Pieza | Instancia de un negocio (apagada) | SaaS (encendida) |
|---|---|---|
| Registro público | Cerrado tras la primera organización | Abierto: cada alta crea su organización, slug = id |
| Cuenta de equipo (alta interna) | Membresía que pone el dueño | Igual; no crea organización |
| `/api/bot/*` | Con `BOT_API_KEY` | 404 |
| `resolveInstanceOrg()` | La única organización | `null` (falla cerrado) |
| Firma del despacho | `BOT_API_KEY` | `BRAIN_DEPLOYMENT_SECRET` (≥ 32) |
| Marca y apariencia sin sesión | Las del negocio | Las de por defecto |
| API v1 | La llave debe ser de la organización de la instancia | Vale la organización de la llave (su creador sigue en ella) |
| OAuth del MCP | Funciona | 404 (depende de «la organización de la instancia»; pendiente) |

Apagada, nada cambia.

## Credencial del cerebro

`credencialDelCerebro(secreto, org)` = base64url sin relleno de
`HMAC-SHA256(secreto, "vocero:cerebro:v1:{org}")`, igual que `app/multiorg.py`
de Nea. `tests/unit/saas-base.test.ts` fija valores calculados aparte en Python.
La usa la superficie `/api/brains/*` (saas-02).

## Fuera de alcance (siguientes fases)

- `/api/brains/*` compatible con Nea (saas-02).
- Banderas (`AGENDA`, `CHANNELS`, `ATRIBUCION`) por organización y planes.
- Una sola app de Meta para todos los números.
- Fila y límites fuera del proceso.
- OAuth del MCP por organización.
- La tarjeta «Quién responde» sigue mirando `BOT_API_KEY`; en el SaaS dirá que no
  hay cerebro hasta saas-02.

## Verificación

- Unit: `tests/unit/saas-base.test.ts`.
- E2E: `scripts/e2e-saas-base.mjs` (`pnpm test:e2e:saas-base`) con la app viva,
  `SAAS=on` y una base local vacía: dos altas, dos organizaciones aisladas, una
  cuenta de equipo sin organización nueva, `/api/bot/*` en 404 y 401 sin sesión.
