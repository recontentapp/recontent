// Local oxlint JS plugin: house rules that oxlint has no built-in equivalent for.

const BLOCK_STATEMENTS = [
  'IfStatement',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'SwitchStatement',
  'TryStatement',
]

// `return` only asks for a blank line before it, a function declaration only after it.
const PADDED_STATEMENTS = [...BLOCK_STATEMENTS, 'ReturnStatement', 'FunctionDeclaration']

/** `export function f() {}` is padded like `function f() {}`. */
function unwrapExport(node) {
  return (node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration') &&
    node.declaration
    ? node.declaration
    : node
}

/** Whether the statement ends with a `}` of its own (not a braceless `if (x) return`). */
function endsWithBlock(node) {
  if (node.type === 'FunctionDeclaration') {
    return true
  }

  if (node.type === 'IfStatement') {
    return endsWithBlock(node.alternate ?? node.consequent)
  }

  if (node.type === 'BlockStatement') {
    return true
  }

  if (node.type === 'SwitchStatement' || node.type === 'TryStatement') {
    return true
  }

  // A `do … while (...)` ends with the condition, not a `}`.
  if (node.type === 'DoWhileStatement') {
    return false
  }

  if (BLOCK_STATEMENTS.includes(node.type)) {
    return node.body.type === 'BlockStatement'
  }

  return false
}

const blankLinePadding = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [
      {
        type: 'object',
        properties: { statements: { type: 'array', items: { enum: PADDED_STATEMENTS } } },
        additionalProperties: false,
      },
    ],
    messages: {
      after: 'Add a blank line after this block.',
      before: 'Add a blank line before this statement.',
    },
  },
  create(context) {
    const statements = new Set(context.options[0]?.statements ?? ['IfStatement'])
    const sourceCode = context.sourceCode
    const text = sourceCode.text
    function lineAt(index) {
      return sourceCode.getLocFromIndex(index).line
    }

    function check(body) {
      for (let i = 1; i < body.length; i++) {
        const prev = body[i - 1]
        const node = body[i]
        const closed = unwrapExport(prev)
        const after = statements.has(closed.type) && endsWithBlock(closed)
        const before = statements.has(node.type) && node.type !== 'FunctionDeclaration'

        if (!after && !before) {
          continue
        }

        const end = prev.range[1]
        // A comment trailing the previous statement stays on its line.
        let tail = end
        const lineEnd = text.indexOf('\n', end)
        const rest = text.slice(end, lineEnd === -1 ? text.length : lineEnd)

        if (/^\s*(\/\/.*|\/\*.*\*\/\s*)$/.test(rest)) {
          tail = lineEnd === -1 ? text.length : lineEnd
        }

        const tailLine = lineAt(tail)
        let messageId

        if (after) {
          const next = sourceCode.getTokenAfter(prev, { includeComments: true })

          if (next.loc.start.line - tailLine < 2) {
            messageId = 'after'
          }
        }

        if (!messageId && before) {
          // Comments written directly above the block belong to it.
          let top = lineAt(node.range[0])
          const comments = sourceCode.getCommentsBefore(node)

          for (let c = comments.length - 1; c >= 0; c--) {
            const startLine = lineAt(comments[c].range[0])

            if (startLine <= tailLine || lineAt(comments[c].range[1]) < top - 1) {
              break
            }

            top = startLine
          }

          if (top - tailLine < 2) {
            messageId = 'before'
          }
        }

        if (!messageId) {
          continue
        }

        context.report({
          node: messageId === 'after' ? prev : node,
          loc:
            messageId === 'after'
              ? { start: sourceCode.getLocFromIndex(end - 1), end: sourceCode.getLocFromIndex(end) }
              : {
                  start: sourceCode.getLocFromIndex(node.range[0]),
                  end: sourceCode.getLocFromIndex(node.range[0] + 1),
                },
          messageId,
          fix: (fixer) => fixer.insertTextAfterRange([tail, tail], '\n'),
        })
      }
    }

    return {
      Program: (node) => check(node.body),
      BlockStatement: (node) => check(node.body),
      StaticBlock: (node) => check(node.body),
      SwitchCase: (node) => check(node.consequent),
    }
  },
}

export default {
  meta: { name: 'recontent' },
  rules: { 'blank-line-padding': blankLinePadding },
}
