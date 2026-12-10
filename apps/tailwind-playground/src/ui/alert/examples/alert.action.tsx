import { Alert, Button } from '@/ui'

export function AlertWithAction() {
  return (
    <div className="w-[28rem]">
      <Alert
        variant="warning"
        title="2 members have not enabled 2FA"
        action={
          <Button size="sm" variant="outline">
            Remind
          </Button>
        }
      />
    </div>
  )
}
