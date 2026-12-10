import { ReactNode } from 'react'

export type AspectRatioProps = {
  /** Width divided by height: `16 / 9`, `4 / 3`, `1`. */
  ratio: number
  /** Content stretched to fill the box, usually an image or a video. */
  children: ReactNode
}

/**
 * Box that keeps a width-to-height ratio while its width changes.
 *
 * @example <caption>Widescreen image</caption> ./examples/aspect-ratio.image.tsx
 *
 * @stories ./aspect-ratio.stories.tsx
 *
 * @category Layout
 */
export function AspectRatio({ ratio, children }: AspectRatioProps) {
  return (
    <div
      className="relative w-full overflow-hidden rounded-lg bg-muted *:absolute *:inset-0 *:size-full *:object-cover"
      style={{ aspectRatio: ratio }}
    >
      {children}
    </div>
  )
}
