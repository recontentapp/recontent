import { cx } from '../lib/cx'

const sizes = { sm: 'size-3.5', md: 'size-4', lg: 'size-6' }

export type SpinnerProps = {
  /**
   * Rendered size, matching {@link Icon} sizes.
   * @default 'md'
   */
  size?: keyof typeof sizes
  /**
   * Accessible name announced while loading. Pass `''` when a parent already announces the
   * busy state, as a loading {@link Button} does.
   * @default 'Loading'
   */
  label?: string
}

/**
 * Indeterminate loading indicator.
 *
 * @usage Use a spinner for waits under a few seconds on a small area. Prefer a
 * {@link Skeleton} while a whole region loads, a {@link Progress} when the duration is known,
 * and `loading` on a {@link Button} for submit actions.
 *
 * @example <caption>Sizes</caption> ./examples/spinner.sizes.tsx
 *
 * @stories ./spinner.stories.tsx
 *
 * @category Feedback
 */
export function Spinner({ size = 'md', label = 'Loading' }: SpinnerProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      role={label ? 'status' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={cx('shrink-0 animate-spin', sizes[size])}
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  )
}

/**
 * Former name of the spinner, kept while call sites migrate.
 *
 * @deprecated Use {@link Spinner} instead: same props, aligned with the shadcn/ui name.
 *
 * @category Feedback
 */
export function Loader(props: SpinnerProps) {
  return <Spinner {...props} />
}
