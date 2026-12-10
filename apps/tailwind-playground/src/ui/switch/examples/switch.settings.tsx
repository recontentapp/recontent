import { Separator, Switch } from '@/ui'

export function SwitchSettings() {
  return (
    <div className="grid w-96 gap-4 rounded-xl border p-4">
      <Switch
        label="Email notifications"
        description="Mentions, assignments and replies."
        defaultChecked
      />
      <Separator />
      <Switch label="Push notifications" description="On every device you are signed in to." />
      <Separator />
      <Switch label="Two-factor authentication" description="Managed by your admin." disabled />
    </div>
  )
}
