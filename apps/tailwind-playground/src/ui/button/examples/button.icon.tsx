import { Button } from '@/ui'

export function ButtonWithIcon() {
  return (
    <div className="flex items-center gap-2">
      <Button icon="mail">Login with email</Button>
      <Button variant="outline" icon="download">
        Export
      </Button>
      <Button variant="ghost" icon="trash" label="Delete" />
    </div>
  )
}
