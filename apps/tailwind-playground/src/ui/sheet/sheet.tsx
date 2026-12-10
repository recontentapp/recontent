import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { ReactElement, ReactNode } from 'react'

import { DialogClose } from '../dialog/dialog'
import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { backdrop, focusRing } from '../lib/styles'

const sides = {
  right: 'right-0 border-l data-ending-style:translate-x-full data-starting-style:translate-x-full',
  left: 'left-0 border-r data-ending-style:-translate-x-full data-starting-style:-translate-x-full',
}

export type SheetProps = {
  /** Element that opens the sheet, usually a {@link Button}. Omit it to control `open`. */
  trigger?: ReactElement
  /** Heading, also the sheet's accessible name. */
  title: string
  /** One sentence under the title. */
  description?: string
  /**
   * Edge of the screen the sheet slides from.
   * @default 'right'
   */
  side?: keyof typeof sides
  /** Actions pinned to the bottom. Wrap the cancel button in {@link Sheet.Close}. */
  footer?: ReactNode
  /** Controlled open state. */
  open?: boolean
  /** Called with the next open state. */
  onOpenChange?: (open: boolean) => void
  children?: ReactNode
}

/**
 * Panel sliding from the edge of the screen, for long forms and details.
 *
 * @usage Prefer a sheet over a {@link Dialog} when content is long, or when the user benefits
 * from keeping the page in view, like filtering a list.
 *
 * @example <caption>Filters</caption> ./examples/sheet.filters.tsx
 *
 * @stories ./sheet.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/sheet
 *
 * @category Overlays
 */
function SheetRoot({
  trigger,
  title,
  description,
  side = 'right',
  footer,
  open,
  onOpenChange,
  children,
}: SheetProps) {
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {trigger && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup
          className={cx(
            'fixed inset-y-0 z-50 flex w-3/4 max-w-sheet flex-col gap-6 bg-background p-6 shadow-lg transition-transform duration-normal ease-standard',
            sides[side],
          )}
        >
          <div className="grid gap-1.5 pr-6">
            <BaseDialog.Title className="text-heading">{title}</BaseDialog.Title>
            {description && (
              <BaseDialog.Description className="text-muted-foreground">
                {description}
              </BaseDialog.Description>
            )}
          </div>
          <div className="flex-1 overflow-y-auto">{children}</div>
          {footer && <div className="flex justify-end gap-2">{footer}</div>}
          <BaseDialog.Close
            aria-label="Close"
            className={cx(
              'absolute top-4 right-4 cursor-pointer rounded-sm text-muted-foreground hover:text-foreground',
              focusRing,
            )}
          >
            <Icon name="x" />
          </BaseDialog.Close>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export const Sheet = Object.assign(SheetRoot, { Close: DialogClose })
