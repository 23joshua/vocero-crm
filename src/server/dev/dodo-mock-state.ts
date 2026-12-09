/**
 * saas-05 — Estado del mock de Dodo Payments (solo entorno de pruebas, tras
 * `mockGuard()`). Guarda las sesiones de checkout, las suscripciones que el
 * «pago» creó y los productos con su precio, para que el arnés pueda afirmar
 * sobre lo que el CRM le mandó a Dodo.
 */

export type SesionMock = {
  sessionId: string;
  productoId: string;
  returnUrl: string;
  metadata: Record<string, string>;
  email: string | null;
  pagada: string | null;
};

export type SuscripcionMock = {
  id: string;
  sessionId: string;
  productoId: string;
  metadata: Record<string, string>;
  clienteId: string;
  email: string | null;
};

type Estado = {
  sesiones: Map<string, SesionMock>;
  suscripciones: Map<string, SuscripcionMock>;
  /** product_id → precio en centavos de USD. */
  productos: Map<string, number>;
  /** Cuerpos de checkout recibidos (sin la llave). */
  checkouts: unknown[];
  siguiente: number;
};

const g = globalThis as unknown as { __dodoMock?: Estado };

export function dodoMockState(): Estado {
  if (!g.__dodoMock) {
    g.__dodoMock = {
      sesiones: new Map(),
      suscripciones: new Map(),
      productos: new Map(),
      checkouts: [],
      siguiente: 1,
    };
  }
  return g.__dodoMock;
}

export function resetDodoMock(): void {
  const s = dodoMockState();
  s.sesiones.clear();
  s.suscripciones.clear();
  s.productos.clear();
  s.checkouts.length = 0;
  s.siguiente = 1;
}
