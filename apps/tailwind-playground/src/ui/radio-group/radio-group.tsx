import { Radio } from '@base-ui/react/radio'
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group'

import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

/** One choice of a {@link RadioGroup}. */
export type RadioOption = {
  value: string
  label: string
  /** Secondary text under the label. */
  description?: string
  disabled?: boolean
}

export type RadioGroupProps = {
  options: RadioOption[]
  /** Controlled selected value. */
  value?: string
  /** Initial selected value when uncontrolled. */
  defaultValue?: string
  /** Called with the selected value. */
  onValueChange?: (value: string) => void
  /** Name submitted with the form. */
  name?: string
  /**
   * Stacks options vertically or lays them out in a row.
   * @default 'vertical'
   */
  orientation?: 'vertical' | 'horizontal'
  /** @default false */
  disabled?: boolean
}

/**
 * Single choice among a few mutually exclusive options, all visible at once.
 *
 * @usage Use it for 2–5 options the user should compare. Use a {@link Select} for longer
 * lists. Always preselect the most common option unless choosing is the point.
 *
 * @example <caption>Basic</caption> ./examples/radio-group.basic.tsx
 * @example <caption>With descriptions</caption> ./examples/radio-group.descriptions.tsx
 *
 * @stories ./radio-group.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/radio
 *
 * @category Forms
 */
export function RadioGroup({
  options,
  value,
  defaultValue,
  onValueChange,
  name,
  orientation = 'vertical',
  disabled = false,
}: RadioGroupProps) {
  return (
    <BaseRadioGroup
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      name={name}
      disabled={disabled}
      className={cx('flex gap-3', orientation === 'vertical' ? 'flex-col' : 'flex-row gap-6')}
    >
      {options.map((option) => (
        <label key={option.value} className="flex items-start gap-3 has-data-disabled:opacity-50">
          <Radio.Root
            value={option.value}
            disabled={option.disabled}
            className={cx(
              'mt-px flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-background shadow-xs data-checked:border-primary',
              focusRing,
            )}
          >
            <Radio.Indicator className="size-2 rounded-full bg-primary" />
          </Radio.Root>
          <span className="grid gap-1">
            <span className="text-label">{option.label}</span>
            {option.description && (
              <span className="text-caption text-muted-foreground">{option.description}</span>
            )}
          </span>
        </label>
      ))}
    </BaseRadioGroup>
  )
}
