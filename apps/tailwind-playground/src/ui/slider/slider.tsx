import { Slider as BaseSlider } from '@base-ui/react/slider'

import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type SliderProps = {
  /** Controlled value. */
  value?: number
  /** Initial value when uncontrolled. */
  defaultValue?: number
  /** Called continuously while dragging. */
  onValueChange?: (value: number) => void
  /** @default 0 */
  min?: number
  /** @default 100 */
  max?: number
  /**
   * Granularity of the value, also the arrow key increment.
   * @default 1
   */
  step?: number
  /**
   * Shows the current value next to the track.
   * @default false
   */
  showValue?: boolean
  /** @default false */
  disabled?: boolean
}

/**
 * Picks a number in a range by dragging a thumb.
 *
 * @usage Use a slider when the exact number matters less than the relative position, like
 * volume or opacity. Set `showValue` or use an {@link Input} when precision matters.
 *
 * @example <caption>Basic</caption>
 * <Slider defaultValue={40} />
 * @example <caption>In a field</caption> ./examples/slider.field.tsx
 *
 * @stories ./slider.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/slider
 *
 * @category Forms
 */
export function Slider({
  value,
  defaultValue,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  showValue = false,
  disabled = false,
}: SliderProps) {
  return (
    <BaseSlider.Root
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className="flex w-full items-center gap-4 data-disabled:opacity-50"
    >
      <BaseSlider.Control className="flex h-5 grow cursor-pointer touch-none items-center select-none">
        <BaseSlider.Track className="h-1.5 w-full rounded-full bg-muted">
          <BaseSlider.Indicator className="rounded-full bg-primary" />
          <BaseSlider.Thumb
            className={cx(
              'size-4 rounded-full border border-primary bg-background shadow-sm transition-[box-shadow]',
              focusRing,
            )}
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
      {showValue && <BaseSlider.Value className="w-8 text-right text-caption tabular-nums" />}
    </BaseSlider.Root>
  )
}
