import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { eq as sql_eq, lt } from "drizzle-orm";
import { getDb, getSql, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { multiReplicaEnabled } from "@/server/replicas/flag";

/**
 * Bus de eventos in-process por organización (contrato sse.md).
 * Publicar SIEMPRE después del commit de BD. Una instancia = un proceso,
 * así que un EventEmitter es suficiente (sin colas externas — Constitución II).
 *
 * saas-08 (B4) — Con `MULTI_REPLICA=on` hay varias réplicas y el navegador
 * puede estar conectado a otra que la que publica. Entonces cada evento se
 * emite aquí (igual que siempre) Y viaja por LISTEN/NOTIFY de Postgres a las
 * demás, que lo emiten en su propio bus. Sigue sin colas externas. Si el
 * NOTIFY falla, el evento local ya salió y el catch-up del SSE (refetch con
 * `since=`) cubre a las demás réplicas.
 */

export type SseEvent =
  | { type: "message.new"; data: { conversationId: string; message: unknown } }
  | {
      type: "message.status";
      data: {
        conversationId: string;
        messageId: string;
        status: string;
        /** Motivo del fallo, presente solo cuando status = "failed". */
        error?: string | null;
      };
    }
  /**
   * 044 — El adjunto de un mensaje terminó de descargarse (o falló): sin
   * esto la burbuja se quedaba en «descargando…» hasta recargar.
   */
  | {
      type: "message.media";
      data: { conversationId: string; messageId: string; media: unknown };
    }
  /** 074 — Un mensaje se editó (texto o pie): se pinta el nuevo y la marca. */
  | {
      type: "message.updated";
      data: {
        conversationId: string;
        messageId: string;
        text: string | null;
        /** Pie nuevo si lo editado fue el de un adjunto; si no, null. */
        caption: string | null;
        editedAt: string;
        originalText: string | null;
      };
    }
  | { type: "conversation.updated"; data: { conversation: unknown } }
  /** 026 — alguien del equipo eliminó la conversación: se quita de la bandeja. */
  | {
      type: "conversation.deleted";
      data: { conversationId: string; contactId: string; contactDeleted: boolean };
    }
  /** 050 — una nota interna nueva o borrada: el hilo abierto la pinta o la quita. */
  | { type: "note.new"; data: { conversationId: string; note: unknown } }
  /** 072 — Cambiaron las reacciones de un mensaje (del cliente o del equipo). */
  | {
      type: "reaction.updated";
      data: { conversationId: string; messageId: string; reactions: unknown };
    }
  | { type: "note.deleted"; data: { conversationId: string; noteId: string } }
  /** 015 — algo cambió en la agenda: la pantalla de Citas se refresca sola. */
  | { type: "booking.updated"; data: { bookingId: string } }
  | {
      type: "lab.run";
      data: {
        runId: string;
        status: string;
        progress: { done: number; total: number };
        score?: number | null;
      };
    };

const globalForBus = globalThis as unknown as { __voceroBus?: EventEmitter };

function getBus(): EventEmitter {
  if (!globalForBus.__voceroBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalForBus.__voceroBus = bus;
  }
  return globalForBus.__voceroBus;
}

export function publish(organizationId: string, event: SseEvent): void {
  getBus().emit(`org:${organizationId}`, event);
  if (multiReplicaEnabled()) void difundir(organizationId, event);
}

export function subscribe(
  organizationId: string,
  listener: (event: SseEvent) => void
): () => void {
  const bus = getBus();
  const channel = `org:${organizationId}`;
  bus.on(channel, listener);
  if (multiReplicaEnabled()) void escucharReplicas();
  return () => bus.off(channel, listener);
}

/* ---------------- saas-08: entre réplicas (LISTEN/NOTIFY) ---------------- */

export const CANAL_BUS = "vocero_bus";
/** Por debajo del límite de 8000 bytes de NOTIFY, con margen. */
export const MAX_NOTIFY_BYTES = 7000;
/** Lo que vive un evento grande en `bus_evento` antes del barrido. */
const VIDA_EVENTO_MS = 5 * 60_000;

/** Lo que viaja en el NOTIFY: el evento entero, o el id de `bus_evento`. */
export type Aviso =
  | { o: string; org: string; e: SseEvent }
  | { o: string; org: string; id: string };

const globalReplicas = globalThis as unknown as {
  __voceroInstancia?: string;
  __voceroEscucha?: Promise<void> | null;
  __voceroBarridoBus?: number;
};

/** Identidad de ESTE proceso: para no re-emitir lo que él mismo publicó. */
export function instancia(): string {
  globalReplicas.__voceroInstancia ??= randomUUID();
  return globalReplicas.__voceroInstancia;
}

/** Pura: el aviso para un evento, o null si no cabe en un NOTIFY. */
export function avisoEnLinea(org: string, event: SseEvent, o = instancia()): string | null {
  const texto = JSON.stringify({ o, org, e: event } satisfies Aviso);
  return Buffer.byteLength(texto, "utf8") <= MAX_NOTIFY_BYTES ? texto : null;
}

async function difundir(org: string, event: SseEvent): Promise<void> {
  try {
    const sql = getSql();
    const enLinea = avisoEnLinea(org, event);
    if (enLinea) {
      await sql`select pg_notify(${CANAL_BUS}, ${enLinea})`;
      return;
    }
    const id = newId("busEvento");
    await getDb().insert(schema.busEvento).values({ id, organizationId: org, payload: event });
    await sql`select pg_notify(${CANAL_BUS}, ${JSON.stringify({ o: instancia(), org, id } satisfies Aviso)})`;
    await barrerEventosViejos();
  } catch (err) {
    console.error("[bus] no se pudo difundir a las otras réplicas:", err instanceof Error ? err.message : err);
  }
}

async function barrerEventosViejos(): Promise<void> {
  const ahora = Date.now();
  if (ahora - (globalReplicas.__voceroBarridoBus ?? 0) < 60_000) return;
  globalReplicas.__voceroBarridoBus = ahora;
  await getDb()
    .delete(schema.busEvento)
    .where(lt(schema.busEvento.createdAt, new Date(ahora - VIDA_EVENTO_MS)));
}

/**
 * Lo que hace una réplica con un aviso de otra: lo emite en su bus local.
 * Se exporta (con el lector inyectable) para probarlo sin Postgres.
 */
export async function recibirAviso(
  texto: string,
  leer: (org: string, id: string) => Promise<SseEvent | null> = leerEventoGuardado
): Promise<boolean> {
  let aviso: Aviso;
  try {
    aviso = JSON.parse(texto) as Aviso;
  } catch {
    return false;
  }
  if (!aviso || typeof aviso.org !== "string" || aviso.o === instancia()) return false;
  const event = "e" in aviso ? aviso.e : await leer(aviso.org, aviso.id).catch(() => null);
  if (!event) return false;
  getBus().emit(`org:${aviso.org}`, event);
  return true;
}

async function leerEventoGuardado(org: string, id: string): Promise<SseEvent | null> {
  const [fila] = await getDb()
    .select({ payload: schema.busEvento.payload })
    .from(schema.busEvento)
    .where(scoped(schema.busEvento.organizationId, org, eqId(id)))
    .limit(1);
  return (fila?.payload as SseEvent | undefined) ?? null;
}

const eqId = (id: string) => sql_eq(schema.busEvento.id, id);

/**
 * Una sola escucha por proceso (también tras un hot reload): `postgres` abre
 * una conexión dedicada para LISTEN y la reconecta sola. Si falla, se puede
 * reintentar en la siguiente suscripción.
 */
function escucharReplicas(): Promise<void> {
  if (!globalReplicas.__voceroEscucha) {
    globalReplicas.__voceroEscucha = getSql()
      .listen(CANAL_BUS, (texto) => void recibirAviso(texto))
      .then(() => undefined)
      .catch((err) => {
        globalReplicas.__voceroEscucha = null;
        console.error("[bus] no se pudo escuchar a las otras réplicas:", err instanceof Error ? err.message : err);
      });
  }
  return globalReplicas.__voceroEscucha;
}
