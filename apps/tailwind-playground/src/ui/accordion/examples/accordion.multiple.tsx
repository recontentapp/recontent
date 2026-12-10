import { Accordion } from '@/ui'

export function AccordionMultiple() {
  return (
    <div className="w-96">
      <Accordion multiple defaultValue={['shipping', 'returns']}>
        <Accordion.Item value="shipping" title="Shipping">
          Orders ship within two business days.
        </Accordion.Item>
        <Accordion.Item value="returns" title="Returns">
          Return unused items within 30 days.
        </Accordion.Item>
        <Accordion.Item value="warranty" title="Warranty" disabled>
          Available on hardware only.
        </Accordion.Item>
      </Accordion>
    </div>
  )
}
