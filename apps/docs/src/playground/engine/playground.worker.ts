import { applyAstPatch } from './ast-patcher.ts'
import { evaluatePlaygroundConfig } from './evaluator.ts'
import { createPlaygroundTsService, type PlaygroundTsService } from './ts-service.ts'
import type { AstPatchRequest } from './types.ts'

export type WorkerRequest =
  | { id: number; type: 'evaluate'; code: string }
  | { id: number; type: 'patch'; code: string; patch: AstPatchRequest }
  | { id: number; type: 'ts-diagnostics'; code: string }
  | { id: number; type: 'ts-complete'; code: string; offset: number }
  | { id: number; type: 'ts-hover'; code: string; offset: number }

let tsService: PlaygroundTsService | null = null

function getTsService(): PlaygroundTsService {
  if (!tsService) {
    tsService = createPlaygroundTsService()
  }

  return tsService
}

function post(message: unknown) {
  // WorkerGlobalScope.postMessage does not accept a targetOrigin argument.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  self.postMessage(message)
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data

  try {
    if (req.type === 'evaluate') {
      const result = await evaluatePlaygroundConfig(req.code)
      post({ id: req.id, ok: true, result })

      return
    }

    if (req.type === 'patch') {
      const patched = applyAstPatch(req.code, req.patch)
      post({ id: req.id, ok: true, result: patched })

      return
    }

    if (req.type === 'ts-diagnostics') {
      const result = getTsService().getDiagnostics(req.code)
      post({ id: req.id, ok: true, result })

      return
    }

    if (req.type === 'ts-complete') {
      const result = getTsService().getCompletions(req.code, req.offset)
      post({ id: req.id, ok: true, result })

      return
    }

    if (req.type === 'ts-hover') {
      const result = getTsService().getHover(req.code, req.offset)
      post({ id: req.id, ok: true, result })
    }
  } catch (err) {
    post({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
