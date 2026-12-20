/** Inline SVG icons for the analysis controls (currentColor, 16px by default). */
import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const IconFirst = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="3" width="2" height="10" rx="0.5" />
    <path d="M13 3.5v9a.5.5 0 0 1-.8.4L6 8.4a.5.5 0 0 1 0-.8l6.2-4.5a.5.5 0 0 1 .8.4z" />
  </Svg>
);

export const IconPrev = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11 3.5v9a.5.5 0 0 1-.8.4L4 8.4a.5.5 0 0 1 0-.8l6.2-4.5a.5.5 0 0 1 .8.4z" />
  </Svg>
);

export const IconNext = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3.5v9a.5.5 0 0 0 .8.4L12 8.4a.5.5 0 0 0 0-.8L5.8 3.1a.5.5 0 0 0-.8.4z" />
  </Svg>
);

export const IconLast = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 3.5v9a.5.5 0 0 0 .8.4L10 8.4a.5.5 0 0 0 0-.8L3.8 3.1a.5.5 0 0 0-.8.4z" />
    <rect x="12" y="3" width="2" height="10" rx="0.5" />
  </Svg>
);

export const IconMenu = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="3" r="1.5" />
    <circle cx="8" cy="8" r="1.5" />
    <circle cx="8" cy="13" r="1.5" />
  </Svg>
);
