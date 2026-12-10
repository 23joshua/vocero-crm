import { and, eq, isNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";

/**
 * saas-08 (B4) — Latido de las corridas del Laboratorio, para varias réplicas.
 *
 * Antes, al arrancar, el proceso marcaba como fallidas TODAS las corridas
 * `running`: con dos réplicas, reiniciar una mataba las corridas que la otra
 * seguía ejecutando. Y si una réplica moría sin que otra arrancara, sus
 * corridas quedaban `running` para siempre y el índice
 * `test_run_org_running_uq` bloqueaba nuevas corridas de ese negocio.
 *
 * Ahora la réplica que ejecuta una corrida renueva `latido_at` cada
 * `LATIDO_MS`; un barrido (al arrancar y cada `BARRIDO_HUERFANAS_MS`, en
 * todas las réplicas) solo da por huérfana la que lleva más de
 * `LIMITE_HUERFANA_MS` sin latir. El límite es 4 latidos: un hipo de la base
 * o del event loop no basta para matar una corrida viva.
 */

/** Cada cuánto la réplica que ejecuta una corrida renueva su latido. */
export const LATIDO_MS = 30_000;
/** Sin latido durante este tiempo, la corrida se da por huérfana. */
export const LIMITE_HUERFANA_MS = 2 * 60_000;
/** Cada cuánto se buscan corridas huérfanas. */
export const BARRIDO_HUERFANAS_MS = 60_000;

export const ERROR_HUERFANA =
  "Interrumpida: el servidor que la ejecutaba dejó de responder";

/**
 * Pura: ¿la corrida `running` quedó sin quien la ejecute? Sin latido todavía
 * (corrida de una versión anterior, o recién insertada) cuenta desde que
 * empezó.
 */
export function esHuerfana(
  corrida: { latidoAt: Date | null; startedAt: Date },
  ahora: Date,
  limiteMs: number = LIMITE_HUERFANA_MS
): boolean {
  const ultimaSenal = corrida.latidoAt ?? corrida.startedAt;
  return ahora.getTime() - ultimaSenal.getTime() > limiteMs;
}

type Temporizadores = {
  setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval: (t: ReturnType<typeof setInterval>) => void;
};

/**
 * Renueva el latido de la corrida cada `LATIDO_MS` hasta que se llame a la
 * función devuelta (idempotente). `latir` y los temporizadores se inyectan
 * para probarlo sin base ni reloj real.
 */
export function iniciarLatido(
  runId: string,
  organizationId: string,
  opciones: {
    latir?: (runId: string, organizationId: string) => Promise<void>;
    intervaloMs?: number;
    temporizadores?: Temporizadores;
  } = {}
): () => void {
  const latir = opciones.latir ?? renovarLatido;
  const t = opciones.temporizadores ?? { setInterval, clearInterval };
  const timer = t.setInterval(() => {
    void latir(runId, organizationId).catch((err) => {
      // Un latido perdido no tumba la corrida: el siguiente lo repone, y el
      // límite deja margen para varios.
      console.error(`[lab] no se pudo renovar el latido de ${runId}:`, err);
    });
  }, opciones.intervaloMs ?? LATIDO_MS);
  (timer as { unref?: () => void }).unref?.();
  let detenido = false;
  return () => {
    if (detenido) return;
    detenido = true;
    t.clearInterval(timer);
  };
}

/** Escribe `latido_at = now()`, solo mientras siga `running` (no revive una fallida). */
export async function renovarLatido(
  runId: string,
  organizationId: string
): Promise<void> {
  await getDb()
    .update(schema.agentTestRun)
    .set({ latidoAt: new Date() })
    .where(
      scoped(
        schema.agentTestRun.organizationId,
        organizationId,
        eq(schema.agentTestRun.id, runId),
        eq(schema.agentTestRun.status, "running")
      )
    );
}

type Estado = { timer: NodeJS.Timeout | null; corriendo: boolean };
// En globalThis, como los otros barridos: en dev los módulos se evalúan más
// de una vez y todas las copias deben compartir un solo intervalo.
const g = globalThis as unknown as { __voceroLabHuerfanas?: Estado };

function estado(): Estado {
  g.__voceroLabHuerfanas ??= { timer: null, corriendo: false };
  return g.__voceroLabHuerfanas;
}

/** Arranca el barrido periódico de corridas huérfanas (idempotente). */
export function iniciarBarridoHuerfanas(): void {
  const e = estado();
  if (e.timer) return;
  e.timer = setInterval(() => void barrerHuerfanas(), BARRIDO_HUERFANAS_MS);
  e.timer.unref?.();
}

export function detenerBarridoHuerfanas(): void {
  const e = estado();
  if (e.timer) clearInterval(e.timer);
  e.timer = null;
}

/**
 * Una pasada: marca como fallidas las corridas `running` sin latido reciente.
 * Recorre todos los negocios a propósito (es la limpieza de fondo); cada
 * UPDATE va con su negocio y repite la condición de orfandad en SQL, así que
 * una corrida que latió entre la lectura y la escritura no se toca. No se
 * solapa consigo misma y nunca lanza. Devuelve cuántas marcó.
 */
export async function barrerHuerfanas(ahora: Date = new Date()): Promise<number> {
  const e = estado();
  if (e.corriendo) return 0;
  e.corriendo = true;
  let marcadas = 0;
  try {
    const db = getDb();
    const run = schema.agentTestRun;
    const corte = new Date(ahora.getTime() - LIMITE_HUERFANA_MS);
    const enCurso = await db
      .select({
        id: run.id,
        organizationId: run.organizationId,
        latidoAt: run.latidoAt,
        startedAt: run.startedAt,
      })
      .from(run)
      .where(eq(run.status, "running"));

    for (const corrida of enCurso) {
      if (!esHuerfana(corrida, ahora)) continue;
      const filas = await db
        .update(run)
        .set({ status: "failed", error: ERROR_HUERFANA, finishedAt: ahora })
        .where(
          scoped(
            run.organizationId,
            corrida.organizationId,
            eq(run.id, corrida.id),
            eq(run.status, "running"),
            or(lt(run.latidoAt, corte), and(isNull(run.latidoAt), lt(run.startedAt, corte)))
          )
        )
        .returning({ id: run.id });
      if (!filas[0]) continue;
      marcadas++;
      // Igual que una corrida que falla al ejecutarse: el Laboratorio abierto
      // lo ve en vivo.
      publish(corrida.organizationId, {
        type: "lab.run",
        data: { runId: corrida.id, status: "failed", progress: { done: 0, total: 0 } },
      });
    }
    if (marcadas > 0) {
      console.log(
        `[lab] ${marcadas} corrida(s) del Laboratorio sin latido marcada(s) como fallida(s)`
      );
    }
  } catch (err) {
    // La BD puede no estar lista aún al arrancar: se reintenta en la siguiente.
    console.error("[lab] el barrido de corridas huérfanas falló; se reintenta:", err);
  } finally {
    e.corriendo = false;
  }
  return marcadas;
}
