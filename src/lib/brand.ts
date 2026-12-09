/**
 * La marca Lorho CRM — producto de la agencia LORHO CREATE.
 *
 * Vive aquí, sin React, porque la usan dos mundos: los componentes (el
 * wordmark del panel lateral y del login) y el servidor (el favicon y el icono
 * de la app, que se sirven generados). Tener el dibujo en un solo sitio es lo
 * que garantiza que la pestaña y la barra lateral enseñen el MISMO símbolo.
 *
 * Según el manual de marca:
 * - El wordmark es "LORHO" en Sora ExtraBold, relleno de filamentos en
 *   degradado (violeta → coral → navy → turquesa), con la palabra secundaria
 *   ("CRM") debajo, a la derecha, fina, en mayúsculas y espaciada. Nunca en
 *   negrita ni centrada; sin sombras ni contornos; el eslogan nunca va dentro
 *   del logo.
 * - Por debajo de 180 px de ancho se usa la versión monocromática.
 * - El símbolo (favicon, avatar, riel) es un monograma "LO" simple: la L
 *   blanca y una O turquesa sobre el mosaico violeta → navy, legible a 16 px.
 */

/** Paleta oficial (no sigue al white-label: es la identidad). */
export const LORHO = {
  violeta: "#7054c4",
  turquesa: "#29c8aa",
  coral: "#e58c85",
  navy: "#14213d",
  nube: "#f8f7fc",
} as const;

/** Paradas del degradado de los filamentos, en el orden del manual. */
export const LORHO_GRADIENT_STOPS = [
  LORHO.violeta,
  LORHO.coral,
  "#2a3f7a", // navy aclarado: el navy puro se pierde dentro de la letra
  LORHO.turquesa,
] as const;

/** La palabra principal del wordmark. */
export const LORHO_WORD = "LORHO";

/** La palabra secundaria del producto (en la agencia es "CREATE"). */
export const LORHO_PRODUCT_WORD = "CRM";

/** Firma de la agencia, para el login y los créditos. */
export const LORHO_AGENCY = "LORHO CREATE";

/** Eslogan institucional: separado del logo, opcional en el login. */
export const LORHO_SLOGAN = "Dream. Create. Transform.";

/**
 * Símbolo en un lienzo de 24×24. La L es un trazo relleno (no una letra de
 * fuente: el favicon no tiene Sora); la O es un anillo turquesa.
 */
export const BRAND_SYMBOL_L = "M4.6 4.5h3.9v11.1h7.1v3.9H4.6z";
export const BRAND_SYMBOL_O = { cx: 15.6, cy: 8.6, r: 2.9, stroke: 2.3 } as const;

/** Final del degradado del mosaico: el navy de la marca. */
export const BRAND_TILE_END = LORHO.navy;

/**
 * ¿Esta instancia se llama Lorho? Solo entonces se dibuja el logo de la
 * marca: un negocio que rebautizó el CRM no debe ver el logo de otro producto
 * en su barra lateral ni en su pestaña. El nombre por defecto es "Lorho CRM",
 * así que una instancia sin configurar lo ve de inmediato. Vale "Lorho" o
 * "Lorho CRM", sin importar mayúsculas ni espacios.
 */
export function isLorhoName(name: string): boolean {
  const n = name.trim().toLowerCase().replace(/\s+/g, " ");
  return n === "lorho" || n === "lorho crm";
}

/** El símbolo sobre su mosaico, como SVG suelto (favicon y app-icon). */
export function lorhoSymbolSvg(opts: {
  /** Lado del lienzo en px. */
  size: number;
  /** Inicio del degradado del mosaico (el acento de la instancia). */
  from: string;
  /** Radio de las esquinas en unidades de 64 (0 = a sangre). */
  radius: number;
  /** Sin mosaico: solo el monograma (el contenedor pone el fondo). */
  bare?: boolean;
}): string {
  const { size, from, radius, bare = false } = opts;
  const o = BRAND_SYMBOL_O;
  const fondo = bare
    ? ""
    : [
        `<defs><linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">`,
        `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${BRAND_TILE_END}"/>`,
        `</linearGradient></defs>`,
        `<rect width="64" height="64" rx="${radius}" fill="url(#g)"/>`,
      ].join("");
  // El monograma ocupa ~68 % del mosaico, centrado.
  const escala = bare ? 64 / 24 : 2.2;
  const desplazamiento = bare ? 0 : (64 - 24 * escala) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">`,
    fondo,
    `<g transform="translate(${desplazamiento} ${desplazamiento}) scale(${escala})">`,
    `<path d="${BRAND_SYMBOL_L}" fill="#ffffff"/>`,
    `<circle cx="${o.cx}" cy="${o.cy}" r="${o.r}" fill="none" stroke="${LORHO.turquesa}" stroke-width="${o.stroke}"/>`,
    `</g></svg>`,
  ].join("");
}
