import { Separator as BaseSeparator } from '@base-ui/react/separator'

export type SeparatorProps = {
  /**
   * Direction of the line. A vertical separator stretches to its row's height.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
}

/**
 * Thin line dividing content into groups.
 *
 * @example <caption>Horizontal and vertical</caption> ./examples/separator.basic.tsx
 *
 * @stories ./separator.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/separator
 *
 * @category Layout
 */
export function Separator({ orientation = 'horizontal' }: SeparatorProps) {
  return (
    <BaseSeparator
      orientation={orientation}
      className="shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:w-px data-[orientation=vertical]:self-stretch"
    />
  )
}
