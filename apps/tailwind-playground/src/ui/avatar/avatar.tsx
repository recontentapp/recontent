import { Avatar as BaseAvatar } from '@base-ui/react/avatar'

import { cx } from '../lib/cx'

const sizes = { sm: 'size-6 text-caption', md: 'size-8 text-caption', lg: 'size-12 text-body' }

export type AvatarProps = {
  /** Full name: the image's alt text and the source of the fallback initials. */
  name: string
  /** Image URL. Initials show while it loads or when it fails. */
  src?: string
  /**
   * Diameter: `sm` 24px, `md` 32px, `lg` 48px.
   * @default 'md'
   */
  size?: keyof typeof sizes
}

/**
 * Picture of a person, with their initials as a fallback.
 *
 * @example <caption>Image and fallback</caption> ./examples/avatar.fallback.tsx
 * @example <caption>Stacked</caption> ./examples/avatar.stacked.tsx
 *
 * @stories ./avatar.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/avatar
 *
 * @category Data display
 */
export function Avatar({ name, src, size = 'md' }: AvatarProps) {
  return (
    <BaseAvatar.Root
      className={cx(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted align-middle font-medium text-muted-foreground select-none',
        sizes[size],
      )}
    >
      {src && <BaseAvatar.Image src={src} alt={name} className="size-full object-cover" />}
      <BaseAvatar.Fallback delay={src ? 600 : 0}>{initials(name)}</BaseAvatar.Fallback>
    </BaseAvatar.Root>
  )
}

function initials(name: string) {
  const words = name.trim().split(/\s+/)
  const letters = words.length > 1 ? [words[0], words.at(-1)] : words

  return letters.map((word) => word?.charAt(0).toUpperCase()).join('')
}
