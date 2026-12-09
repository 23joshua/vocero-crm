import type { Branding } from "@/lib/branding";
import {
  BRAND_SYMBOL_L,
  BRAND_SYMBOL_O,
  LORHO,
  LORHO_PRODUCT_WORD,
  LORHO_WORD,
  isLorhoName,
} from "@/lib/brand";
import { faviconHref, faviconInitial } from "@/lib/favicon";
import { cn } from "@/lib/utils";

/**
 * Lo que la marca necesita para dibujarse: el nombre, el acento y si hay
 * logo subido (el acento entra en la URL versionada del icono generado).
 */
export type BrandingMark = Pick<Branding, "name" | "accent" | "favicon">;

/**
 * El símbolo de Lorho: el monograma "LO" (la L hereda `currentColor`, la O es
 * turquesa de marca). Es el de la pestaña y el del riel: sale de `lib/brand`.
 */
export function BrandMark({
  className,
  ring = LORHO.turquesa,
}: {
  className?: string;
  ring?: string;
}) {
  const o = BRAND_SYMBOL_O;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d={BRAND_SYMBOL_L} fill="currentColor" />
      <circle cx={o.cx} cy={o.cy} r={o.r} fill="none" stroke={ring} strokeWidth={o.stroke} />
    </svg>
  );
}

/**
 * Mosaico cuadrado: es el favicon en grande. Con un logo subido lleva el logo
 * (el MISMO archivo y la MISMA URL versionada que la pestaña, así lo que se
 * sube en Ajustes → Marca se ve en los dos sitios); sin él, el símbolo de
 * Lorho sobre violeta → navy, o la inicial del nombre white-label sobre el
 * degradado del acento.
 */
export function BrandTile({
  branding,
  className,
}: {
  branding: BrandingMark;
  className?: string;
}) {
  const lorho = !branding.favicon && isLorhoName(branding.name);
  return (
    <span
      className={cn(
        lorho ? "lorho-tile text-white" : "brand-tile text-brand-fg",
        "flex shrink-0 items-center justify-center overflow-hidden",
        className
      )}
      aria-hidden
    >
      {branding.favicon ? (
        // Sin next/image a propósito: es un archivo de una ruta propia, ya
        // pequeño; pasarlo por el optimizador sería trabajo para no ahorrar.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={faviconHref(branding)}
          alt=""
          className="h-full w-full object-contain"
        />
      ) : lorho ? (
        <BrandMark className="h-[68%] w-[68%]" />
      ) : (
        <span className="font-display font-bold leading-none">
          {faviconInitial(branding.name)}
        </span>
      )}
    </span>
  );
}

const WORD_SIZE = {
  md: "text-[22px]",
  lg: "text-[58px]",
} as const;

const SUB_SIZE = {
  md: "mt-[3px] text-[8.5px]",
  lg: "mt-1.5 text-[14px]",
} as const;

const TILE_SIZE = {
  md: "h-[30px] w-[30px] rounded-[9px] text-[15px]",
  lg: "h-[44px] w-[44px] rounded-[13px] text-[22px]",
} as const;

/**
 * El wordmark "LORHO" + "CRM", reconstruido en texto (nítido a cualquier
 * tamaño): "LORHO" en Sora ExtraBold y, debajo y a la derecha, "CRM" fino,
 * en mayúsculas y espaciado. Nunca centrado ni en negrita.
 *
 * - `cromatica` (≥ 180 px, login): letras rellenas de filamentos en
 *   degradado; en tema oscuro pasa sola a la versión inversa (blanca).
 * - `mono` (espacios chicos, como la barra): monocromática en el acento,
 *   que el manual pide por debajo de 180 px de ancho.
 */
export function LorhoWordmark({
  size = "md",
  variant = size === "lg" ? "cromatica" : "mono",
  className,
}: {
  size?: keyof typeof WORD_SIZE;
  variant?: "cromatica" | "mono";
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex flex-col items-end leading-none", className)}
      aria-label={`${LORHO_WORD} ${LORHO_PRODUCT_WORD}`}
      role="img"
    >
      <span
        className={cn(
          "font-display font-[800] leading-[0.92] tracking-[-0.025em]",
          WORD_SIZE[size],
          variant === "cromatica" ? "lorho-wordmark-cromatica" : "text-brand-ink"
        )}
        aria-hidden
      >
        {LORHO_WORD}
      </span>
      <span
        className={cn(
          // El espaciado deja un hueco al final de la última letra: el margen
          // negativo lo devuelve para que "CRM" quede alineado a la derecha.
          "font-display font-[300] uppercase leading-none tracking-[0.42em] -mr-[0.42em] text-text-2",
          SUB_SIZE[size]
        )}
        aria-hidden
      >
        {LORHO_PRODUCT_WORD}
      </span>
    </span>
  );
}

/**
 * La marca completa. Con el nombre de Lorho (y sin logo subido), el wordmark
 * oficial. Una instancia rebautizada ve en su lugar el mosaico con la inicial
 * y su nombre (white-label). Con logo subido gana el logo, se llame como se
 * llame: quien sube un archivo quiere verlo.
 */
export function BrandLogo({
  branding,
  size = "md",
  className,
}: {
  branding: BrandingMark;
  size?: keyof typeof WORD_SIZE;
  className?: string;
}) {
  if (isLorhoName(branding.name) && !branding.favicon) {
    return (
      <span className={cn("flex items-center text-foreground", className)}>
        <LorhoWordmark size={size} />
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <BrandTile branding={branding} className={TILE_SIZE[size]} />
      <span
        className={cn(
          "truncate font-display font-[700] leading-none tracking-tight",
          size === "lg" ? "text-[26px]" : "text-[17px]"
        )}
      >
        {branding.name}
      </span>
    </span>
  );
}
