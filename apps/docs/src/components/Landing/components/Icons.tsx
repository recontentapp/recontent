const baseSvgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.85,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const

export function MoonIcon() {
  return (
    <svg {...baseSvgProps}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  )
}

export function SunIcon() {
  return (
    <svg {...baseSvgProps}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  )
}

export function CopyIcon() {
  return (
    <svg {...baseSvgProps}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

export function CheckIcon() {
  return (
    <svg {...baseSvgProps}>
      <path d="M5 12.5 9.5 17 19 7.5" />
    </svg>
  )
}

export function ArrowRightIcon() {
  return (
    <svg {...baseSvgProps}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

export function ArrowUpRightIcon() {
  return (
    <svg {...baseSvgProps}>
      <path d="M7 17 17 7M9 7h8v8" />
    </svg>
  )
}

/** The 3-slab geometric emblem extracted from Recontent's logo. */
export function LogoMark({ className }: { className?: string }) {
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
        fill="#2563EB"
      />
      <path
        d="M6.89 15.94L37.89 15.94C38.99 15.94 39.70 16.84 39.47 17.94L38.53 22.34C38.30 23.44 37.21 24.34 36.11 24.34L5.11 24.34C4.01 24.34 3.30 23.44 3.53 22.34L4.47 17.94C4.70 16.84 5.79 15.94 6.89 15.94Z"
        fill="#FFD84D"
      />
      <path
        d="M9.19 5.14L40.19 5.14C41.29 5.14 42.00 6.04 41.76 7.14L40.83 11.54C40.59 12.64 39.50 13.54 38.40 13.54L7.40 13.54C6.30 13.54 5.59 12.64 5.83 11.54L6.76 7.14C7.00 6.04 8.09 5.14 9.19 5.14ZM13.50 1.54L19.90 1.54C20.62 1.54 21.08 2.12 20.93 2.84L20.22 6.14L11.22 6.14L11.93 2.84C12.08 2.12 12.78 1.54 13.50 1.54ZM31.00 1.54L37.40 1.54C38.12 1.54 38.58 2.12 38.43 2.84L37.72 6.14L28.72 6.14L29.43 2.84C29.58 2.12 30.28 1.54 31.00 1.54Z"
        fill="#F05A3C"
      />
    </svg>
  )
}
