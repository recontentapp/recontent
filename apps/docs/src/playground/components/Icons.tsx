const BASE_SVG_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const

/** The 3-slab geometric emblem from Recontent's brand mark. */
export function LogoMark({
  className,
  monochrome = false,
}: {
  className?: string
  monochrome?: boolean
}) {
  return (
    <svg
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 44 37"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4.60 26.74L35.60 26.74C36.70 26.74 37.40 27.64 37.17 28.74L36.24 33.14C36.00 34.24 34.91 35.14 33.81 35.14L2.81 35.14C1.71 35.14 1.00 34.24 1.24 33.14L2.17 28.74C2.40 27.64 3.50 26.74 4.60 26.74Z"
        fill={monochrome ? 'currentColor' : '#2563EB'}
      />
      <path
        d="M6.89 15.94L37.89 15.94C38.99 15.94 39.70 16.84 39.47 17.94L38.53 22.34C38.30 23.44 37.21 24.34 36.11 24.34L5.11 24.34C4.01 24.34 3.30 23.44 3.53 22.34L4.47 17.94C4.70 16.84 5.79 15.94 6.89 15.94Z"
        fill={monochrome ? 'currentColor' : '#FFD84D'}
      />
      <path
        d="M9.19 5.14L40.19 5.14C41.29 5.14 42.00 6.04 41.76 7.14L40.83 11.54C40.59 12.64 39.50 13.54 38.40 13.54L7.40 13.54C6.30 13.54 5.59 12.64 5.83 11.54L6.76 7.14C7.00 6.04 8.09 5.14 9.19 5.14ZM13.50 1.54L19.90 1.54C20.62 1.54 21.08 2.12 20.93 2.84L20.22 6.14L11.22 6.14L11.93 2.84C12.08 2.12 12.78 1.54 13.50 1.54ZM31.00 1.54L37.40 1.54C38.12 1.54 38.58 2.12 38.43 2.84L37.72 6.14L28.72 6.14L29.43 2.84C29.58 2.12 30.28 1.54 31.00 1.54Z"
        fill={monochrome ? 'currentColor' : '#F05A3C'}
      />
    </svg>
  )
}

export function CodeIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="m16 18 6-6-6-6" />
      <path d="m8 6-6 6 6 6" />
    </svg>
  )
}

export function LayersIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
      <path d="m3 12 9 4.5 9-4.5" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </svg>
  )
}

export function ContrastIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function OutputsIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />
      <path d="M8 7h8" />
      <path d="M8 11h5" />
    </svg>
  )
}

export function PreviewIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
    </svg>
  )
}

export function ReloadIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

export function CopyIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

export function CheckIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="M5 12.5 9.5 17 19 7.5" />
    </svg>
  )
}

export function ShareIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  )
}

export function DownloadIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  )
}

export function InspectIcon() {
  return (
    <svg {...BASE_SVG_PROPS}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v4" />
      <path d="M12 18v4" />
      <path d="M2 12h4" />
      <path d="M18 12h4" />
    </svg>
  )
}
