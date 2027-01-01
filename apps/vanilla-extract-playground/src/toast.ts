export type ToastAction = {
  label: string
  onClick: () => void
}

export type ToastOptions = {
  description?: string
  action?: ToastAction
}

export type ToastPromiseMessages<T> = {
  loading: string
  success: string | ((value: T) => string)
  error: string | ((error: unknown) => string)
}

export type ToastEntry = {
  id: string
  tone: 'success' | 'error' | 'info'
  title: string
  description?: string
  action?: ToastAction
}

type Listener = (entry: ToastEntry) => void

const listeners = new Set<Listener>()
let nextId = 1

function emit(tone: ToastEntry['tone'], title: string, options?: ToastOptions): string {
  const id = `toast-${nextId++}`
  const entry: ToastEntry = {
    id,
    tone,
    title,
    ...(options?.description !== undefined ? { description: options.description } : {}),
    ...(options?.action !== undefined ? { action: options.action } : {}),
  }

  for (const listener of listeners) {
    listener(entry)
  }

  return id
}

/**
 * Imperative toast API for transient confirmation and background status messages.
 */
export const toast = {
  success(title: string, options?: ToastOptions): string {
    return emit('success', title, options)
  },
  error(title: string, options?: ToastOptions): string {
    return emit('error', title, options)
  },
  async promise<T>(work: Promise<T>, messages: ToastPromiseMessages<T>): Promise<T> {
    emit('info', messages.loading)

    try {
      const value = await work
      const successTitle =
        typeof messages.success === 'function' ? messages.success(value) : messages.success
      emit('success', successTitle)

      return value
    } catch (error) {
      const errorTitle =
        typeof messages.error === 'function' ? messages.error(error) : messages.error
      emit('error', errorTitle)
      throw error
    }
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener)

    return () => {
      listeners.delete(listener)
    }
  },
}
