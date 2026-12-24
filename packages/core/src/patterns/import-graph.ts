import { isTestOrStoryFile } from './ast-helpers.js'

export function computeReverseClosure(
  seeds: ReadonlySet<string>,
  allFiles: ReadonlySet<string>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const reverseGraph = new Map<string, Set<string>>()

  for (const [importer, targets] of edges) {
    for (const target of targets) {
      let dependents = reverseGraph.get(target)

      if (!dependents) {
        dependents = new Set()
        reverseGraph.set(target, dependents)
      }

      dependents.add(importer)
    }
  }

  const visited = new Set<string>()
  const queue: string[] = []

  for (const seed of seeds) {
    if ((allFiles.has(seed) || reverseGraph.has(seed)) && !visited.has(seed)) {
      visited.add(seed)
      queue.push(seed)
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const dependents = reverseGraph.get(queue[i])

    if (!dependents) {
      continue
    }

    for (const dep of dependents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        queue.push(dep)
      }
    }
  }

  const affected = new Set<string>()

  for (const file of visited) {
    if (allFiles.has(file)) {
      affected.add(file)
    }
  }

  return affected
}

export function computeForwardClosure(
  startFiles: ReadonlySet<string>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const closure = new Set<string>(startFiles)
  const queue = [...startFiles]

  for (let i = 0; i < queue.length; i++) {
    const targets = edges.get(queue[i])

    if (!targets) {
      continue
    }

    for (const target of targets) {
      if (!closure.has(target)) {
        closure.add(target)
        queue.push(target)
      }
    }
  }

  return closure
}

/**
 * Detects top-level strongly connected components (mutually importing production files,
 * including cycles between a single JSX file and a `.ts` barrel) with no external
 * production importers, so they are evaluated as root files rather than stamped with
 * `unknownAncestor: true`.
 */
export function findTopLevelCycleRoots(
  importedJsxCandidateCount: number,
  importEdges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const topLevelCycleRoots = new Set<string>()

  if (importedJsxCandidateCount < 1) {
    return topLevelCycleRoots
  }

  const prodNodes = new Set<string>()
  const queue: string[] = []

  for (const importer of importEdges.keys()) {
    if (isTestOrStoryFile(importer) || !/\.(?:tsx|jsx)$/i.test(importer)) {
      continue
    }

    if (!prodNodes.has(importer)) {
      prodNodes.add(importer)
      queue.push(importer)
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const targets = importEdges.get(queue[i])

    if (!targets) {
      continue
    }

    for (const t of targets) {
      if (!prodNodes.has(t)) {
        prodNodes.add(t)
        queue.push(t)
      }
    }
  }

  if (prodNodes.size < 2) {
    return topLevelCycleRoots
  }

  // Tarjan's SCC on the production import graph
  let nextIndex = 0
  const indices = new Map<string, number>()
  const lowlink = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const sccIdByNode = new Map<string, number>()
  const sccs: string[][] = []

  function strongConnect(v: string): void {
    indices.set(v, nextIndex)
    lowlink.set(v, nextIndex)
    nextIndex += 1
    stack.push(v)
    onStack.add(v)

    const edges = importEdges.get(v)

    if (edges) {
      for (const w of edges) {
        if (!prodNodes.has(w)) {
          continue
        }

        if (!indices.has(w)) {
          strongConnect(w)
          lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!))
        } else if (onStack.has(w)) {
          lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!))
        }
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const sccId = sccs.length
      const comp: string[] = []

      while (true) {
        const w = stack.pop()!
        onStack.delete(w)
        sccIdByNode.set(w, sccId)
        comp.push(w)

        if (w === v) {
          break
        }
      }

      sccs.push(comp)
    }
  }

  for (const node of prodNodes) {
    if (!indices.has(node)) {
      strongConnect(node)
    }
  }

  const hasExternalImporter = new Uint8Array(sccs.length)

  for (const importer of prodNodes) {
    const targets = importEdges.get(importer)

    if (!targets) {
      continue
    }

    const srcScc = sccIdByNode.get(importer)

    for (const t of targets) {
      const dstScc = sccIdByNode.get(t)

      if (dstScc !== undefined && dstScc !== srcScc) {
        hasExternalImporter[dstScc] = 1
      }
    }
  }

  for (let id = 0; id < sccs.length; id++) {
    if (hasExternalImporter[id] === 0 && sccs[id].length >= 2) {
      for (const member of sccs[id]) {
        topLevelCycleRoots.add(member)
      }
    }
  }

  return topLevelCycleRoots
}
