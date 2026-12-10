import { ReactNode } from 'react'

import { cx } from '../lib/cx'

type HeadingLevel = 1 | 2 | 3 | 4

const sizes = {
  display: 'text-display',
  title: 'text-title',
  heading: 'text-heading',
}

const defaultSizes: Record<HeadingLevel, keyof typeof sizes> = {
  1: 'display',
  2: 'title',
  3: 'heading',
  4: 'heading',
}

export type HeadingProps = {
  /**
   * Document outline level, rendered as `h1`–`h4`.
   * @default 2
   */
  level?: HeadingLevel
  /**
   * Visual size, when it must differ from the level (a page's `h1` set as `title`).
   * Defaults to `display` for level 1, `title` for level 2 and `heading` below.
   */
  size?: keyof typeof sizes
  children: ReactNode
}

/**
 * Section title in the type scale.
 *
 * @usage Pick `level` from the document outline, never from the look you want: one `h1` per
 * page, no skipped levels. Override the look with `size`.
 *
 * @example <caption>Levels</caption> ./examples/heading.levels.tsx
 * @example <caption>Size override</caption>
 * <Heading level={1} size="title">Billing</Heading>
 *
 * @stories ./heading.stories.tsx
 *
 * @category Foundations
 */
export function Heading({ level = 2, size, children }: HeadingProps) {
  const Tag = `h${level}` as const

  return <Tag className={cx('text-foreground', sizes[size ?? defaultSizes[level]])}>{children}</Tag>
}
