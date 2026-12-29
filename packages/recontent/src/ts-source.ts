export type SourceValue = { value: string; source?: true }
export type SourceTree = { [key: string]: SourceTree | SourceValue }

function isSourceValue(value: SourceTree | SourceValue): value is SourceValue {
  return typeof (value as SourceValue).value === 'string'
}

const ESCAPE_STRING_TEST_RE = /[\\'\r\n\u2028\u2029]/
const ESCAPE_TEMPLATE_TEST_RE = /[\\`\r\n\u2028\u2029]|\$\{/
const NUMERIC_KEY_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const QUOTED_NUM_KEY_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?$/
const IDENT_KEY_RE = /^[A-Za-z_$][\w$]*$/
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/

function escapeLineTerminators(value: string): string {
  return value
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

export function escapeString(value: string): string {
  if (!ESCAPE_STRING_TEST_RE.test(value)) {
    return value
  }

  return escapeLineTerminators(value.replaceAll('\\', '\\\\').replaceAll("'", "\\'"))
}

export function escapeTemplateLiteral(value: string): string {
  if (!ESCAPE_TEMPLATE_TEST_RE.test(value)) {
    return value
  }

  return escapeLineTerminators(
    value.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${'),
  )
}

export function isNumericKey(key: string): boolean {
  return NUMERIC_KEY_RE.test(key)
}

export function quotedKey(key: string): string {
  // Negative keys like "-1" are invalid unquoted JS/TS object property names.
  return QUOTED_NUM_KEY_RE.test(key) ? key : JSON.stringify(key)
}

export function objectPropertyKey(key: string): string {
  return IDENT_KEY_RE.test(key) ? key : JSON.stringify(key)
}

export function propertyAccess(root: string, path: readonly string[]): string {
  let reference = root

  for (let i = 0; i < path.length; i++) {
    const segment = path[i]

    if (IDENT_KEY_RE.test(segment)) {
      reference += `.${segment}`
    } else if (ARRAY_INDEX_RE.test(segment)) {
      reference += `[${segment}]`
    } else {
      reference += `[${JSON.stringify(segment)}]`
    }
  }

  return reference
}

export function setTreeValue(
  tree: SourceTree,
  path: readonly string[],
  value: SourceValue | SourceTree,
): void {
  const lastIndex = path.length - 1

  if (lastIndex < 0) {
    throw new Error('Cannot generate a token value without a path.')
  }

  let current = tree

  for (let i = 0; i < lastIndex; i++) {
    const segment = path[i]
    const child = Object.hasOwn(current, segment) ? current[segment] : undefined

    if (!child || isSourceValue(child)) {
      current[segment] = Object.create(null) as SourceTree
    }

    current = current[segment] as SourceTree
  }

  const key = path[lastIndex]

  if (!key) {
    throw new Error('Cannot generate a token value without a path.')
  }

  current[key] = value
}

export function formatTree(tree: SourceTree, indent = '', contract = false): string {
  const lines: string[] = []
  const nextIndent = `${indent}  `

  for (const key in tree) {
    if (!Object.hasOwn(tree, key)) {
      continue
    }

    const value = tree[key]
    const keySource = JSON.stringify(key)

    if (isSourceValue(value)) {
      const serialized = contract
        ? 'null'
        : value.source
          ? value.value
          : `'${escapeString(value.value)}'`

      lines.push(`${nextIndent}${keySource}: ${serialized},`)
    } else {
      lines.push(`${nextIndent}${keySource}: ${formatTree(value, nextIndent, contract)},`)
    }
  }

  if (lines.length === 0) {
    return '{}'
  }

  return `{\n${lines.join('\n')}\n${indent}}`
}
