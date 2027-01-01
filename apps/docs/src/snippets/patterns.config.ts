import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from 'recontent'
import { definePattern, noNesting, rawHtml, token } from 'recontent/patterns'
import { designMd, inspect } from 'recontent/plugins'

const ref = defineReferenceTokens({
  color: {
    blue500: tokens.color('#2563eb'),
    white: tokens.color('#ffffff'),
  },
})

const system = defineSystemTokens({
  color: {
    accent: ref.color.blue500,
    background: ref.color.white,
  },
})

const buttonLabel = definePattern({
  id: 'button-label',
  name: 'Button Label',
  category: 'action',
  status: 'required',
  description: 'Requires every Button to pass a non-empty label prop.',
  severity: 'error',
  when: 'Button',
  assert: { kind: 'propConstraints', props: { label: { required: true } } },
  message: 'Button must include a non-empty label prop.',
})

export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: 'src/components/index.ts', importPath: '@acme/ds' },
  patterns: {
    patterns: [
      token({ inlineStyles: { properties: ['color', 'background'] } }),
      rawHtml({ tags: { button: 'Button' } }),
      noNesting({ components: ['Button'] }),
      buttonLabel,
    ],
  },
  plugins: [designMd({ outDir: 'docs' }), inspect({ outDir: 'dist' })],
})
