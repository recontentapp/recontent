import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { ReactNode } from 'react'

import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

/** One tab and its panel. */
export type TabItem = {
  value: string
  label: string
  /** Panel shown while the tab is active. */
  content: ReactNode
  disabled?: boolean
}

export type TabsProps = {
  tabs: TabItem[]
  /** Controlled active tab. */
  value?: string
  /** Initially active tab when uncontrolled. Defaults to the first one. */
  defaultValue?: string
  /** Called with the newly active tab. */
  onValueChange?: (value: string) => void
}

/**
 * Switches between views of the same subject without leaving the page.
 *
 * @usage Tabs split one subject into parallel views ("Overview", "Activity", "Settings").
 * Keep labels to one or two words, and don't use tabs for sequential steps.
 *
 * @example <caption>Account settings</caption> ./examples/tabs.account.tsx
 *
 * @stories ./tabs.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/tabs
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
 *
 * @category Navigation
 */
export function Tabs({ tabs, value, defaultValue, onValueChange }: TabsProps) {
  return (
    <BaseTabs.Root
      value={value}
      defaultValue={defaultValue ?? tabs[0]?.value}
      onValueChange={onValueChange ? (next) => onValueChange(next as string) : undefined}
      className="grid gap-4"
    >
      <BaseTabs.List className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1">
        {tabs.map((tab) => (
          <BaseTabs.Tab
            key={tab.value}
            value={tab.value}
            disabled={tab.disabled}
            className={cx(
              'h-7 cursor-pointer rounded-md px-3 text-label text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-active:bg-background data-active:text-foreground data-active:shadow-sm',
              focusRing,
            )}
          >
            {tab.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {tabs.map((tab) => (
        <BaseTabs.Panel key={tab.value} value={tab.value} className={cx('rounded-md', focusRing)}>
          {tab.content}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  )
}
