import { Toast as BaseToast } from '@base-ui/react/toast'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

const manager = BaseToast.createToastManager()

type ToastType = 'default' | 'success' | 'error'

/** Options of the {@link toast} functions. */
export type ToastOptions = {
  /** Second line, under the title. */
  description?: string
  /** One action button, such as "Undo". */
  action?: { label: string; onClick: () => void }
  /** Milliseconds before dismissal, `0` to keep the toast until dismissed. Defaults to 5000. */
  timeout?: number
}

function show(type: ToastType, title: string, options: ToastOptions = {}) {
  return manager.add({
    type,
    title,
    description: options.description,
    timeout: options.timeout,
    priority: type === 'error' ? 'high' : 'low',
    actionProps: options.action && {
      children: options.action.label,
      onClick: options.action.onClick,
    },
  })
}

/**
 * Shows short-lived notifications in the {@link Toaster}. Each function returns the toast id.
 *
 * ```ts
 * toast.success('Invoice sent', { description: 'Sent to billing@acme.com' })
 * ```
 */
export const toast = {
  show: (title: string, options?: ToastOptions) => show('default', title, options),
  success: (title: string, options?: ToastOptions) => show('success', title, options),
  error: (title: string, options?: ToastOptions) => show('error', title, options),
  dismiss: (id?: string) => manager.close(id),
}

const icons: Partial<Record<string, IconName>> = { success: 'circle-check', error: 'circle-alert' }

/**
 * Renders the notifications created with the imperative `toast` API (`import { toast, Toaster } from '@/ui'`: `toast.show`, `toast.success`, `toast.error`, `toast.dismiss`). Mount it once, at the root of the app.
 *
 * @usage Read the **Toasts** guide for the `toast` API and when to prefer an {@link Alert}.
 *
 * @example <caption>Setup</caption> ./examples/toaster.setup.tsx
 * @example <caption>Types</caption> ./examples/toaster.types.tsx
 * @example <caption>Undo action</caption> ./examples/toaster.undo.tsx
 *
 * @stories ./toaster.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/toast
 *
 * @category Feedback
 */
export function Toaster() {
  return (
    <BaseToast.Provider toastManager={manager} limit={3}>
      <BaseToast.Portal>
        <BaseToast.Viewport className="fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] flex-col-reverse gap-2 sm:w-90">
          <ToastList />
        </BaseToast.Viewport>
      </BaseToast.Portal>
    </BaseToast.Provider>
  )
}

function ToastList() {
  const { toasts } = BaseToast.useToastManager()

  return toasts.map((item) => {
    const icon = item.type ? icons[item.type] : undefined

    return (
      <BaseToast.Root
        key={item.id}
        toast={item}
        className="flex items-start gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg transition-[opacity,translate] duration-normal data-ending-style:translate-x-4 data-ending-style:opacity-0 data-limited:hidden data-starting-style:translate-y-4 data-starting-style:opacity-0 data-[type=error]:text-destructive data-[type=success]:[&>svg]:text-success"
      >
        {icon && <Icon name={icon} />}
        <BaseToast.Content className="grid flex-1 gap-1">
          <BaseToast.Title className="text-label" />
          <BaseToast.Description className="text-muted-foreground" />
        </BaseToast.Content>
        <BaseToast.Action
          className={cx(
            'h-7 shrink-0 cursor-pointer rounded-md border px-2.5 text-caption font-medium text-foreground hover:bg-accent',
            focusRing,
          )}
        />
        <BaseToast.Close
          aria-label="Dismiss"
          className={cx(
            'shrink-0 cursor-pointer rounded-sm text-muted-foreground hover:text-foreground',
            focusRing,
          )}
        >
          <Icon name="x" />
        </BaseToast.Close>
      </BaseToast.Root>
    )
  })
}
