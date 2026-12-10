import { Accordion } from '@/ui'

export function AccordionFaq() {
  return (
    <div className="w-96">
      <Accordion defaultValue={['refunds']}>
        <Accordion.Item value="refunds" title="Can I get a refund?">
          Yes. Cancel within 30 days of your purchase and we refund the full amount.
        </Accordion.Item>
        <Accordion.Item value="seats" title="How are seats counted?">
          Every member with access to at least one project counts as a seat. Guests are free.
        </Accordion.Item>
        <Accordion.Item value="export" title="Can I export my data?">
          Export any project as JSON or CSV from its settings page.
        </Accordion.Item>
      </Accordion>
    </div>
  )
}
