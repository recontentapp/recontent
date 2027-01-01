import { ReactNode } from 'react'

import { cx } from '../lib/cx'

const variants = {
  lead: 'text-lead',
  body: 'text-body',
  label: 'text-label',
  caption: 'text-caption',
  code: 'text-code rounded-sm bg-muted px-1 py-0.5',
}

const tones = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  destructive: 'text-destructive',
  success: 'text-success',
}

export type TextProps = {
  /**
   * Style in the type scale. `code` adds a tinted background for inline code.
   * @default 'body'
   */
  variant?: keyof typeof variants
  /**
   * Text color role.
   * @default 'default'
   */
  tone?: keyof typeof tones
  /**
   * Rendered element. Use `span` inside other text.
   * @default 'p'
   */
  as?: 'p' | 'span' | 'div'
  children: ReactNode
}

/**
 * Running text in the type scale.
 *
 * @example <caption>Variants</caption> ./examples/text.variants.tsx
 * @example <caption>Tones</caption> ./examples/text.tones.tsx
 *
 * @stories ./text.stories.tsx
 *
 * @category Foundations
 */
export function Text({ variant = 'body', tone = 'default', as: Tag = 'p', children }: TextProps) {
  return <Tag className={cx(variants[variant], tones[tone])}>{children}</Tag>
}
