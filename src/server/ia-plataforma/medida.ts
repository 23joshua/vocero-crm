/**
 * saas-04 — Cuánto gastó un pedido de IA, leído de la respuesta del
 * proveedor (formato OpenAI: `usage`). Con la IA a cargo de la plataforma,
 * esto es lo que dice cuánto cuesta cada negocio.
 *
 * - `tokens`: `usage.total_tokens`, o `prompt_tokens + completion_tokens`.
 * - `custoUsd`: `usage.cost`, que OpenRouter devuelve en dólares. Otros
 *   proveedores no lo mandan (no confirmado para cada uno): entonces null y
 *   solo cuentan los tokens.
 *
 * Nunca lanza: un cuerpo que no es JSON (o un stream SSE) se mide como vacío,
 * y el pedido se cuenta igual.
 */
export type MedidaIa = { tokens: number; custoUsd: number | null };

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

export function medirRespuestaIa(cuerpo: string): MedidaIa {
  let usage: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(cuerpo) as { usage?: unknown };
    if (json && typeof json.usage === "object" && json.usage !== null) {
      usage = json.usage as Record<string, unknown>;
    }
  } catch {
    // SSE: el último evento con `usage` trae la cuenta del stream.
    for (const linea of cuerpo.split("\n").reverse()) {
      const datos = linea.startsWith("data:") ? linea.slice(5).trim() : "";
      if (!datos || datos === "[DONE]") continue;
      try {
        const evento = JSON.parse(datos) as { usage?: unknown };
        if (evento && typeof evento.usage === "object" && evento.usage !== null) {
          usage = evento.usage as Record<string, unknown>;
          break;
        }
      } catch {
        // línea que no es JSON: se ignora
      }
    }
  }
  if (!usage) return { tokens: 0, custoUsd: null };
  const total =
    num(usage.total_tokens) ??
    (num(usage.prompt_tokens) ?? 0) + (num(usage.completion_tokens) ?? 0);
  return { tokens: Math.round(total), custoUsd: num(usage.cost) };
}
