import { Progress as BaseProgress } from '@base-ui/react/progress'

export type ProgressProps = {
  /** Completion from 0 to 100, or `null` while the total is unknown. */
  value: number | null
  /** Describes the task, shown above the bar. */
  label?: string
  /**
   * Shows the percentage next to the label.
   * @default false
   */
  showValue?: boolean
}

/**
 * Completion of a task with a known duration, such as an upload.
 *
 * @example <caption>Basic</caption>
 * <Progress value={60} label="Uploading" showValue />
 * @example <caption>Live upload</caption> ./examples/progress.upload.tsx
 *
 * @stories ./progress.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/progress
 *
 * @category Feedback
 */
export function Progress({ value, label, showValue = false }: ProgressProps) {
  return (
    <BaseProgress.Root value={value} className="grid w-full gap-2">
      {(label || showValue) && (
        <div className="flex justify-between">
          {label && <BaseProgress.Label className="text-label">{label}</BaseProgress.Label>}
          {showValue && (
            <BaseProgress.Value className="text-caption text-muted-foreground tabular-nums" />
          )}
        </div>
      )}
      <BaseProgress.Track className="h-2 overflow-hidden rounded-full bg-muted">
        <BaseProgress.Indicator className="bg-primary transition-[width] duration-normal" />
      </BaseProgress.Track>
    </BaseProgress.Root>
  )
}
