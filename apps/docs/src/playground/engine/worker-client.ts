import type {
  AstPatchRequest,
  EvaluationResult,
  PlaygroundDiagnostic,
  TsCompletionItem,
  TsHoverInfo,
} from './types.ts'

const EVAL_TIMEOUT_MS = 1000
const TS_TIMEOUT_MS = 4000

type PendingCall = {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

export class PlaygroundWorkerClient {
  private worker: Worker | null = null
  private nextId = 1
  private pending = new Map<number, PendingCall>()

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./playground.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker.onmessage = (
        event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>,
      ) => {
        const msg = event.data
        const entry = this.pending.get(msg.id)

        if (!entry) {
          return
        }

        clearTimeout(entry.timer)
        this.pending.delete(msg.id)

        if (msg.ok) {
          entry.resolve(msg.result)
        } else {
          entry.reject(new Error(msg.error ?? 'Worker error'))
        }
      }
      this.worker.onerror = (event) => {
        this.resetWorker(event.message || 'Playground worker crashed')
      }
    }

    return this.worker
  }

  private resetWorker(reason: string) {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }

    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
      this.pending.delete(id)
    }
  }

  private call<T>(
    payload: Record<string, unknown>,
    timeoutMs: number,
    abortOnTimeout: boolean,
  ): Promise<T> {
    const worker = this.ensureWorker()
    const id = this.nextId++

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)

        if (abortOnTimeout) {
          this.resetWorker(`Execution timed out after ${timeoutMs}ms (possible infinite loop).`)
        } else {
          reject(new Error(`Request timed out after ${timeoutMs}ms.`))
        }
      }, timeoutMs)

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      })

      // Worker.postMessage does not accept a targetOrigin argument.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage({ ...payload, id })
    })
  }

  async evaluate(code: string): Promise<EvaluationResult> {
    try {
      return await this.call<EvaluationResult>({ type: 'evaluate', code }, EVAL_TIMEOUT_MS, true)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)

      return {
        ok: false,
        tokens: [],
        colorScales: [],
        themes: [],
        contrastPairs: [],
        diagnostics: [{ severity: 'error', source: 'runtime', message }],
        emittedFiles: [],
        previewCss: '',
        themeSelectorMode: 'class',
        themeAttribute: 'data-theme',
        cssPrefix: '',
        astPatchMap: {},
        durationMs: EVAL_TIMEOUT_MS,
      }
    }
  }

  async patch(code: string, patch: AstPatchRequest): Promise<string | null> {
    return this.call<string | null>({ type: 'patch', code, patch }, TS_TIMEOUT_MS, false)
  }

  async getTsDiagnostics(code: string): Promise<PlaygroundDiagnostic[]> {
    try {
      return await this.call<PlaygroundDiagnostic[]>(
        { type: 'ts-diagnostics', code },
        TS_TIMEOUT_MS,
        false,
      )
    } catch {
      return []
    }
  }

  async getCompletions(code: string, offset: number): Promise<TsCompletionItem[]> {
    try {
      return await this.call<TsCompletionItem[]>(
        { type: 'ts-complete', code, offset },
        TS_TIMEOUT_MS,
        false,
      )
    } catch {
      return []
    }
  }

  async getHover(code: string, offset: number): Promise<TsHoverInfo | null> {
    try {
      return await this.call<TsHoverInfo | null>(
        { type: 'ts-hover', code, offset },
        TS_TIMEOUT_MS,
        false,
      )
    } catch {
      return null
    }
  }

  dispose() {
    this.resetWorker('Disposed')
  }
}
