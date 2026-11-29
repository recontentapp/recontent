const MAX_TOKEN_TREE_DEPTH = 64

export function assertWithinMaxDepth(depth: number, path: string[]): void {
  if (depth > MAX_TOKEN_TREE_DEPTH) {
    throw new Error(
      `Token tree nesting exceeds ${MAX_TOKEN_TREE_DEPTH} levels at "${path.join('.')}"; check for a self-referencing object.`,
    )
  }
}
