import type { ComponentProps } from "react";
import { GITHUB_LOGO, LINEAR_LOGO } from "@milagre/shared/provider-logos";
import { ProviderLogoMarks, type LogoSvg } from "@milagre/shared/provider-logo-marks";
import type { ModelProvider } from "../model";
import { useSettings } from "../lib/settings";

const SVG: LogoSvg = {
  Path: "path",
  Defs: "defs",
  LinearGradient: "linearGradient",
  Stop: "stop",
  Mask: "mask",
  Filter: (props: ComponentProps<"filter">) => <filter {...props} colorInterpolationFilters="sRGB" />,
  FeGaussianBlur: "feGaussianBlur",
  G: "g",
};

const SOLID_MARK: Partial<Record<ModelProvider, number>> = { codex: 3.4, kiro: 2.4 };

export function ProviderLogo({
  provider,
  size = 16,
  mono = false,
  optical = mono,
  className = "text-ink",
}: {
  provider: ModelProvider;
  size?: number;
  mono?: boolean;
  optical?: boolean;
  className?: string;
}) {
  const { appearance } = useSettings();
  const simplified = mono || appearance.providerIcons === "simplified";
  const pad = optical ? (SOLID_MARK[provider] ?? 0) : 0;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-pad} ${-pad} ${24 + pad * 2} ${24 + pad * 2}`}
      shapeRendering="geometricPrecision"
      aria-hidden="true"
      data-provider-logo={provider}
      className={`shrink-0 ${className}`}
    >
      <ProviderLogoMarks provider={provider} simplified={simplified} color="currentColor" svg={SVG} />
    </svg>
  );
}

export function LinearLogo({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" data-linear-logo>
      <path d={LINEAR_LOGO.d} fill="currentColor" />
    </svg>
  );
}

/** Milagre's mark without its tile, for rows that show a Milagre tool call or skill. Drawn in the color of the text beside it. */
export function MilagreLogo({ size = 12 }: { size?: number }) {
  const mask = "url(./milagre-mark.png) center / contain no-repeat";
  return (
    <span aria-hidden="true" className="inline-block shrink-0 bg-current" style={{ width: size, height: size, mask, WebkitMask: mask }} data-milagre-logo />
  );
}

export function GithubLogo({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" data-github-logo>
      <path d={GITHUB_LOGO.d} fill="currentColor" />
    </svg>
  );
}
