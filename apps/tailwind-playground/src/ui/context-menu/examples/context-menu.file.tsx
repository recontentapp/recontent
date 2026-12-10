import { ContextMenu } from '@/ui'

export function ContextMenuFile() {
  return (
    <ContextMenu
      target={
        <div className="flex h-36 w-72 items-center justify-center rounded-lg border border-dashed text-muted-foreground">
          Right-click here
        </div>
      }
    >
      <ContextMenu.Item icon="pencil" shortcut="F2">
        Rename
      </ContextMenu.Item>
      <ContextMenu.Item icon="copy" shortcut="⌘D">
        Duplicate
      </ContextMenu.Item>
      <ContextMenu.Item icon="download">Download</ContextMenu.Item>
      <ContextMenu.Separator />
      <ContextMenu.CheckboxItem defaultChecked>Show hidden files</ContextMenu.CheckboxItem>
      <ContextMenu.Separator />
      <ContextMenu.Item icon="trash" destructive shortcut="⌫">
        Move to trash
      </ContextMenu.Item>
    </ContextMenu>
  )
}
