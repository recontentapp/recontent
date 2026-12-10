import { Alert } from '@/ui'

export function AlertVariants() {
  return (
    <div className="grid w-[28rem] gap-3">
      <Alert title="Your trial ends in 3 days">
        Add a payment method to keep your projects after March 31.
      </Alert>
      <Alert variant="success" title="Domain verified">
        docs.acme.com now serves your workspace.
      </Alert>
      <Alert variant="warning" title="Storage almost full">
        You have used 92% of your 10 GB.
      </Alert>
      <Alert variant="destructive" title="Payment failed">
        Update your card to keep your workspace active.
      </Alert>
    </div>
  )
}
