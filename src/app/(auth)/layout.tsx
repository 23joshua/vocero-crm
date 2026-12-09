import { isLorhoName, LORHO, LORHO_AGENCY, LORHO_SLOGAN } from "@/lib/brand";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { getBranding } from "@/server/branding";
import { enabledChannels } from "@/server/channels/enabled";
import { productName } from "@/lib/channels";
import { BrandLogo } from "@/components/brand-mark";

/**
 * Pantalla de entrada con la identidad de LORHO CREATE: fondo Nube limpio,
 * un resplandor violeta y otro turquesa muy discretos y, solo como acento en
 * las esquinas, los filamentos de la marca (nunca detrás del texto). Con la
 * marca Lorho va el wordmark "LORHO CRM" con la firma "por LORHO CREATE" y,
 * abajo y aparte, el eslogan; una instancia white-label ve su nombre y una
 * descripción neutra.
 */
export default async function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const branding = await getBranding().catch(() => DEFAULT_BRANDING);
  const lorho = isLorhoName(branding.name) && !branding.favicon;
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-subtle p-4">
      <div className="brand-glow brand-glow-a" aria-hidden />
      <div className="brand-glow brand-glow-b" aria-hidden />
      {lorho && (
        <>
          <LorhoFilamentos className="lorho-filamentos -right-24 -top-16 hidden h-[340px] w-[520px] md:block" />
          <LorhoFilamentos
            className="lorho-filamentos -bottom-20 -left-28 hidden h-[300px] w-[460px] rotate-180 md:block"
          />
        </>
      )}

      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          {lorho ? (
            <>
              <h1 className="sr-only">{branding.name}</h1>
              <BrandLogo branding={branding} size="lg" />
              <p className="text-[11px] font-medium uppercase tracking-[0.28em] text-text-3">
                por {LORHO_AGENCY}
              </p>
            </>
          ) : (
            <>
              <BrandLogo branding={branding} size="lg" />
              <div>
                <h1 className="sr-only">{branding.name}</h1>
                <p className="text-sm text-text-3">
                  {productName([...enabledChannels()])} con agente de IA
                </p>
              </div>
            </>
          )}
        </div>
        {children}
        {lorho && (
          <p className="mt-8 text-center font-display text-[13px] font-semibold tracking-[0.02em] text-text-3">
            {LORHO_SLOGAN}
          </p>
        )}
      </div>
    </main>
  );
}

/**
 * Los filamentos de la marca: líneas finas que fluyen en el degradado
 * violeta → coral → navy → turquesa. Decorativos y en las esquinas: el
 * manual los quiere como acento, nunca detrás de un texto.
 */
function LorhoFilamentos({ className }: { className?: string }) {
  // Una familia de curvas que se abren en abanico: cada una desplazada un
  // poco respecto a la anterior, como hebras de un mismo haz.
  const hebras = Array.from({ length: 14 }, (_, i) => {
    const d = i * 7;
    return `M-20 ${250 - d} C 120 ${150 - d * 1.4}, 260 ${300 - d * 0.6}, 540 ${70 + d * 0.9}`;
  });
  return (
    <svg
      viewBox="0 0 520 340"
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="lorho-hebras" x1="0" y1="0" x2="520" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={LORHO.violeta} />
          <stop offset="0.38" stopColor={LORHO.coral} />
          <stop offset="0.68" stopColor="#2a3f7a" />
          <stop offset="1" stopColor={LORHO.turquesa} />
        </linearGradient>
      </defs>
      {hebras.map((d, i) => (
        <path
          key={i}
          d={d}
          stroke="url(#lorho-hebras)"
          strokeWidth={i % 4 === 0 ? 1.4 : 0.8}
          strokeOpacity={0.35 + (i % 5) * 0.12}
        />
      ))}
    </svg>
  );
}
