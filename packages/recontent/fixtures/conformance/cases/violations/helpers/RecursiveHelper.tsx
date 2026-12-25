import { Box } from '../../../src/components'

// Mutually recursive local components: MUST NOT infinite-loop during bounded inlining!
export function RecursiveA({ depth = 0 }: { depth?: number }) {
  return <Box>{depth > 0 && <RecursiveB depth={depth - 1} />}</Box>
}

export function RecursiveB({ depth = 0 }: { depth?: number }) {
  return <Box>{depth > 0 && <RecursiveA depth={depth - 1} />}</Box>
}
