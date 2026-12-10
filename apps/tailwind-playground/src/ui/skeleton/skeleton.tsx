import { cx } from '../lib/cx'

const shapes = { text: 'h-4 rounded-sm', block: 'rounded-lg', circle: 'rounded-full' }

export type SkeletonProps = {
  /**
   * `text` stands in for a line of text, `block` for media or cards, `circle` for avatars.
   * @default 'text'
   */
  shape?: keyof typeof shapes
  /**
   * CSS width.
   * @default '100%'
   */
  width?: string
  /** CSS height. Defaults to one line for `text`, and to `width` for `circle`. */
  height?: string
}

/**
 * Placeholder mirroring the layout of content that is loading.
 *
 * @usage Match the final layout closely so nothing jumps when content arrives. Show skeletons
 * for the whole region at once rather than one per request.
 *
 * @example <caption>Profile row</caption> ./examples/skeleton.profile.tsx
 *
 * @stories ./skeleton.stories.tsx
 *
 * @category Feedback
 */
export function Skeleton({ shape = 'text', width = '100%', height }: SkeletonProps) {
  return (
    <div
      aria-hidden
      className={cx('animate-pulse bg-muted', shapes[shape])}
      style={{ width, height: height ?? (shape === 'circle' ? width : undefined) }}
    />
  )
}
