import { Button, DropdownMenu, toast } from '@/ui'

export function DropdownMenuAccount() {
  return (
    <DropdownMenu trigger={<Button variant="outline">My account</Button>}>
      <DropdownMenu.Group label="ada@acme.com">
        <DropdownMenu.Item icon="user" shortcut="⇧⌘P">
          Profile
        </DropdownMenu.Item>
        <DropdownMenu.Item icon="settings" shortcut="⌘,">
          Settings
        </DropdownMenu.Item>
        <DropdownMenu.Item icon="mail" disabled>
          Invite members
        </DropdownMenu.Item>
      </DropdownMenu.Group>
      <DropdownMenu.Separator />
      <DropdownMenu.Item icon="log-out" destructive onSelect={() => toast.show('Signed out')}>
        Sign out
      </DropdownMenu.Item>
    </DropdownMenu>
  )
}
