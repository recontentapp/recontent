import { Button, Tooltip } from '@/ui'

const sides = ['top', 'right', 'bottom', 'left'] as const

export function TooltipSides() {
  return (
    <div className="flex gap-2">
      {sides.map((side) => (
        <Tooltip key={side} side={side} content={`Tooltip on ${side}`}>
          <Button variant="outline">{side}</Button>
        </Tooltip>
      ))}
    </div>
  )
}
