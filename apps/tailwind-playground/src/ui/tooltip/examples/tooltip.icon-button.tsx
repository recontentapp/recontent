import { Button, Tooltip } from '@/ui'

export function TooltipIconButton() {
  return (
    <div className="flex gap-1">
      <Tooltip content="Edit">
        <Button variant="ghost" icon="pencil" label="Edit" />
      </Tooltip>
      <Tooltip content="Duplicate">
        <Button variant="ghost" icon="copy" label="Duplicate" />
      </Tooltip>
      <Tooltip content="Delete">
        <Button variant="ghost" icon="trash" label="Delete" />
      </Tooltip>
    </div>
  )
}
