import { Accordion as BaseAccordion } from '@base-ui/react/accordion'
import { ReactNode } from 'react'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type AccordionProps = {
  /** Values of the items open on first render. */
  defaultValue?: string[]
  /**
   * Lets several items stay open at once.
   * @default false
   */
  multiple?: boolean
  /** {@link Accordion.Item} elements. */
  children: ReactNode
}

/**
 * Stack of headings that each reveal a section of content.
 *
 * @usage Use an accordion to shorten long pages of optional detail, like FAQs. Keep content
 * people always need out of it: collapsed content is easy to miss.
 *
 * @example <caption>FAQ</caption> ./examples/accordion.faq.tsx
 * @example <caption>Multiple open</caption> ./examples/accordion.multiple.tsx
 *
 * @stories ./accordion.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/accordion
 *
 * @category Data display
 */
function AccordionRoot({ defaultValue, multiple = false, children }: AccordionProps) {
  return (
    <BaseAccordion.Root defaultValue={defaultValue} multiple={multiple} className="w-full">
      {children}
    </BaseAccordion.Root>
  )
}

type AccordionItemProps = {
  /** Unique value, referenced by the accordion's `defaultValue`. */
  value: string
  /** Heading shown in the trigger. */
  title: string
  /** @default false */
  disabled?: boolean
  children: ReactNode
}

/** One collapsible section of an {@link Accordion}. */
function AccordionItem({ value, title, disabled = false, children }: AccordionItemProps) {
  return (
    <BaseAccordion.Item value={value} disabled={disabled} className="border-b last:border-b-0">
      <BaseAccordion.Header>
        <BaseAccordion.Trigger
          className={cx(
            'group flex w-full cursor-pointer items-center justify-between gap-4 rounded-md py-4 text-left text-label hover:underline disabled:pointer-events-none disabled:opacity-50',
            focusRing,
          )}
        >
          {title}
          <span className="text-muted-foreground transition-transform duration-normal group-data-panel-open:rotate-180">
            <Icon name="chevron-down" />
          </span>
        </BaseAccordion.Trigger>
      </BaseAccordion.Header>
      <BaseAccordion.Panel className="h-(--accordion-panel-height) overflow-hidden text-muted-foreground transition-[height] duration-normal data-ending-style:h-0 data-starting-style:h-0">
        <div className="pb-4">{children}</div>
      </BaseAccordion.Panel>
    </BaseAccordion.Item>
  )
}

export const Accordion = Object.assign(AccordionRoot, { Item: AccordionItem })
