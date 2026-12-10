import { lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { checkRateLimit, type RateLimitResult } from "@/lib/rate-limit";
import { multiReplicaEnabled } from "./flag";

/**
 * saas-08 (B4) — Límites de pedidos compartidos entre réplicas.
 *
 * `limitar()` es la puerta ÚNICA que usan los handlers. Con `MULTI_REPLICA`
 * apagada devuelve exactamente `checkRateLimit()` (ventana deslizante en
 * memoria, `src/lib/rate-limit.ts`): el comportamiento de siempre.
 *
 * Encendida, cada réplica contaría por su lado y el límite real sería
 * `max × réplicas`. Por eso el conteo pasa a Postgres (`limite_pedido`) con
 * VENTANA FIJA, no deslizante: un solo `INSERT … ON CONFLICT DO UPDATE …
 * RETURNING n` por pedido es atómico entre réplicas, sin transacciones, sin
 * guardar un timestamp por intento y sin Redis (Constitución II). El precio
 * conocido de la ventana fija: en el borde entre dos ventanas pueden pasar
 * hasta `2 × max` pedidos seguidos. Para frenar fuerza bruta y abuso basta.
 *
 * Por qué vive aquí y no en `src/lib/rate-limit.ts`: ese módulo es puro (sin
 * base) y lo importan tests y código que no deben arrastrar la conexión. Este
 * sí habla con la base, y `src/lib/auth` ya importa `@/lib/db`, así que no
 * abre ciclos.
 *
 * Si la base falla, cae al contador en memoria: un límite nunca tumba ni
 * bloquea el pedido. Ninguna llamada corre en el edge (el repo no tiene
 * `middleware.ts`); todas son handlers o hooks en runtime Node.
 */

/** Incrementa el contador de `clave` en la ventana dada y devuelve el nuevo `n`. */
export type ContadorCompartido = (clave: string, ventanaInicio: Date, expiraAt: Date) => Promise<number>;

/** Borra las ventanas vencidas. */
export type LimpiezaCompartida = (antesDe: Date) => Promise<void>;

export type LimitarDeps = {
  now?: number;
  enabled?: boolean;
  contador?: ContadorCompartido;
  limpiar?: LimpiezaCompartida;
};

const contadorPostgres: ContadorCompartido = async (clave, ventanaInicio, expiraAt) => {
  const t = schema.limitePedido;
  const filas = await getDb()
    .insert(t)
    .values({ clave, ventanaInicio, n: 1, expiraAt })
    .onConflictDoUpdate({
      target: [t.clave, t.ventanaInicio],
      set: { n: sql`${t.n} + 1` },
    })
    .returning({ n: t.n });
  const n = filas[0]?.n;
  if (typeof n !== "number") throw new Error("limite_pedido sin RETURNING");
  return n;
};

const limpiezaPostgres: LimpiezaCompartida = async (antesDe) => {
  await getDb().delete(schema.limitePedido).where(lt(schema.limitePedido.expiraAt, antesDe));
};

/** Como mucho una limpieza y un aviso por minuto por proceso. */
const CADA_MINUTO = 60_000;

const estado = globalThis as unknown as {
  __voceroLimiteUltimaLimpieza?: number;
  __voceroLimiteUltimoAviso?: number;
};

function quizaLimpiar(limpiar: LimpiezaCompartida, now: number): void {
  const ultima = estado.__voceroLimiteUltimaLimpieza ?? 0;
  if (now - ultima < CADA_MINUTO) return;
  estado.__voceroLimiteUltimaLimpieza = now;
  // Fuera del camino del pedido: si falla, se reintenta en el próximo minuto.
  void limpiar(new Date(now)).catch((err: unknown) => avisar(err, now));
}

function avisar(err: unknown, now: number): void {
  const ultimo = estado.__voceroLimiteUltimoAviso ?? 0;
  if (now - ultimo < CADA_MINUTO) return;
  estado.__voceroLimiteUltimoAviso = now;
  // Sin la clave (lleva IPs e ids) ni el mensaje completo: solo el tipo de fallo.
  const codigo = (err as { code?: unknown } | null)?.code;
  const tipo = typeof codigo === "string" ? codigo : err instanceof Error ? err.name : "desconocido";
  console.warn(`[limite] la base no respondió (${tipo}); se cuenta en memoria`);
}

/** Ventana fija que contiene `now`: [inicio, fin). */
export function ventanaFija(now: number, windowMs: number): { inicio: Date; fin: Date } {
  const inicio = Math.floor(now / windowMs) * windowMs;
  return { inicio: new Date(inicio), fin: new Date(inicio + windowMs) };
}

export async function limitar(
  key: string,
  opts: { windowMs: number; max: number },
  deps: LimitarDeps = {}
): Promise<RateLimitResult> {
  const now = deps.now ?? Date.now();
  const enabled = deps.enabled ?? multiReplicaEnabled();
  if (!enabled) return checkRateLimit(key, opts, now);

  const { inicio, fin } = ventanaFija(now, opts.windowMs);
  try {
    const n = await (deps.contador ?? contadorPostgres)(key, inicio, fin);
    quizaLimpiar(deps.limpiar ?? limpiezaPostgres, now);
    return { allowed: n <= opts.max, remaining: Math.max(0, opts.max - n) };
  } catch (err) {
    avisar(err, now);
    return checkRateLimit(key, opts, now);
  }
}

/** Solo para tests: olvida la última limpieza y el último aviso. */
export function resetLimiteCompartido(): void {
  estado.__voceroLimiteUltimaLimpieza = undefined;
  estado.__voceroLimiteUltimoAviso = undefined;
}
