/**
 * Small inline SVG icons for the game page (16×16 grid, `currentColor`).
 * Decorative by default: pair them with visible text or an aria-label.
 */
import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const IconFirst = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 3v10M12.5 3.5 7 8l5.5 4.5" />
  </Svg>
);
export const IconPrev = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.5 3.5 5 8l5.5 4.5" />
  </Svg>
);
export const IconNext = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 3.5 11 8l-5.5 4.5" />
  </Svg>
);
export const IconLast = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.5 3v10M3.5 3.5 9 8l-5.5 4.5" />
  </Svg>
);
export const IconFlag = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 14.5V2M3.5 2.5h8l-2 3 2 3h-8" />
  </Svg>
);
export const IconUndo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 3 2.5 6l3 3" />
    <path d="M2.8 6H10a3.5 3.5 0 0 1 0 7H6" />
  </Svg>
);
export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Svg>
);
export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="m3 8.5 3.2 3L13 4.5" />
  </Svg>
);
export const IconHalf = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <path d="M3 6.2 4.6 5v5M12.8 3.2 3.2 12.8M9.5 9.5a1.6 1.6 0 1 1 3 .8L9.5 13h3.2" />
  </Svg>
);
export const IconRepeat = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 7V6a3 3 0 0 1 3-3h8M11 .8 13.4 3 11 5.2M13.5 9v1a3 3 0 0 1-3 3h-8M5 15.2 2.6 13 5 10.8" />
  </Svg>
);
export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 4 4" />
  </Svg>
);
export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2v8.5M4.5 7 8 10.5 11.5 7M2.5 13.5h11" />
  </Svg>
);
export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);
export const IconCpu = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <rect x="4" y="4" width="8" height="8" rx="1" />
    <path d="M6.5 1.5v2.5M9.5 1.5v2.5M6.5 12v2.5M9.5 12v2.5M1.5 6.5H4M1.5 9.5H4M12 6.5h2.5M12 9.5h2.5" />
  </Svg>
);
export const IconArrowRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" />
  </Svg>
);
export const IconEye = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <path d="M1 8s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5Z" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
);
export const IconClock = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 4.5V8l2.5 1.6" />
  </Svg>
);
export const IconCalendar = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <rect x="2" y="3" width="12" height="11" rx="1.5" />
    <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
  </Svg>
);
export const IconInfinity = (p: IconProps) => (
  <Svg {...p} strokeWidth={1.5}>
    <path d="M8 8c-1.5-2-2.6-3-4-3a3 3 0 0 0 0 6c1.4 0 2.5-1 4-3Zm0 0c1.5 2 2.6 3 4 3a3 3 0 0 0 0-6c-1.4 0-2.5 1-4 3Z" />
  </Svg>
);
/** A small line chart: the game review's evaluation graph. */
export const IconChart = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 13.5h12" />
    <path d="m2.5 10.5 3.2-3.5 2.8 2.5L13.5 3.5" />
  </Svg>
);
