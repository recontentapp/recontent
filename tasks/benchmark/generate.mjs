import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { BIN_PATH, REPO_ROOT, createRng, pick, runTimedOnce } from './lib.mjs'

const RECONTENT_PKG_DIR = path.join(REPO_ROOT, 'packages/recontent')

function linkWorkspaceNodeModules(dir) {
  const nm = path.join(dir, 'node_modules')
  mkdirSync(path.join(nm, '@types'), { recursive: true })

  const links = [
    [path.join(nm, 'recontent'), RECONTENT_PKG_DIR],
    [path.join(nm, 'react'), path.join(RECONTENT_PKG_DIR, 'node_modules/react')],
    [path.join(nm, '@types/react'), path.join(RECONTENT_PKG_DIR, 'node_modules/@types/react')],
  ]

  for (const [target, source] of links) {
    if (!existsSync(target) && existsSync(source)) {
      symlinkSync(source, target)
    }
  }
}

function writeFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

function hexColor(rng) {
  const r = Math.floor(40 + rng() * 175)
    .toString(16)
    .padStart(2, '0')
  const g = Math.floor(40 + rng() * 175)
    .toString(16)
    .padStart(2, '0')
  const b = Math.floor(40 + rng() * 175)
    .toString(16)
    .padStart(2, '0')

  return `#${r}${g}${b}`
}

/**
 * Generates a deterministic synthetic Design System project with:
 * - 3 token layers (ref, system, components) scaled to `tokens`
 * - Multi-axis themes (mode, brand, optional density)
 * - React TypeScript components scaled to `components`
 * - Markdown guides & composition patterns
 * - Representative plugin stack (contrast, css, tailwind, typescript, dtcg, docs, designMd, inspect)
 */
export function generateDesignSystem(dir, options = {}) {
  const {
    tokens: targetTokens = 1000,
    components: targetComponents = 100,
    densityAxis = true,
    seed = 0x1001,
  } = options
  const rng = createRng(seed)

  mkdirSync(dir, { recursive: true })
  linkWorkspaceNodeModules(dir)

  // tsconfig.json
  writeFile(
    path.join(dir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          strict: true,
          skipLibCheck: true,
          noEmit: true,
        },
        include: ['src/**/*'],
      },
      null,
      2,
    )}\n`,
  )

  // Shared types for components
  writeFile(
    path.join(dir, 'src/components/shared-types.ts'),
    `export type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
export type Intent = 'neutral' | 'primary' | 'secondary' | 'destructive' | 'success' | 'warning'
export type Align = 'start' | 'center' | 'end'

export interface CommonInteractiveProps {
  /** Disables user interaction and dims the control. */
  disabled?: boolean
  /** Shows a loading indicator and prevents duplicate submissions. */
  loading?: boolean
  /** Visual size scale. */
  size?: Size
  /** Semantic color intent. */
  intent?: Intent
}
`,
  )

  // Core named components referenced by patterns + generated components up to targetComponents
  const coreComponents = [
    {
      name: 'Button',
      category: 'Actions',
      code: `import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import type { CommonInteractiveProps } from './shared-types'

export interface ButtonProps extends ComponentPropsWithoutRef<'button'>, CommonInteractiveProps {
  /** Visual style variant. */
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
  /** Optional leading icon. */
  icon?: ReactNode
}

/**
 * Primary interactive button control.
 * @category Actions
 * @usage Use \`variant="primary"\` once per container or dialog footer.
 * @example <Button variant="primary">Save</Button>
 */
export function Button(props: ButtonProps) {
  return <button {...props} />
}
`,
    },
    {
      name: 'Input',
      category: 'Forms',
      code: `import type { ComponentPropsWithoutRef } from 'react'
import type { Size } from './shared-types'

export interface InputProps extends Omit<ComponentPropsWithoutRef<'input'>, 'size'> {
  /** Input height scale. */
  size?: Size
  /** Marks the field as invalid for assistive technologies. */
  invalid?: boolean
}

/**
 * Single-line text input.
 * @category Forms
 * @usage Always pair with a \`FormField\` label.
 */
export function Input(props: InputProps) {
  return <input {...props} />
}
`,
    },
    {
      name: 'FormField',
      category: 'Forms',
      code: `import type { ReactNode } from 'react'

export interface FormFieldProps {
  /** Visible field label. */
  label: string
  /** Optional helper hint below the control. */
  description?: string
  /** Validation error message. */
  error?: string
  /** Marks the field as required. */
  required?: boolean
  children: ReactNode
}

/**
 * Accessible label + control + error wrapper for form inputs.
 * @category Forms
 */
export function FormField(props: FormFieldProps) {
  return <div>{props.children}</div>
}
`,
    },
    {
      name: 'Dialog',
      category: 'Overlays',
      code: `import type { ReactNode } from 'react'
import type { Size } from './shared-types'

export interface DialogProps {
  /** Controls open state. */
  open?: boolean
  /** Element that opens the dialog. */
  trigger?: ReactNode
  /** Action buttons rendered in the dialog footer. */
  footer?: ReactNode
  /** Dialog width preset. */
  size?: Size
  /** Dialog title. */
  title: string
  children: ReactNode
}

export interface DialogCloseProps {
  /** Accessible label for the close action. */
  label?: string
  children?: ReactNode
}

function DialogClose(props: DialogCloseProps) {
  return <button type="button">{props.children ?? props.label ?? 'Close'}</button>
}

/**
 * Modal dialog overlay with trigger and footer slots.
 * @category Overlays
 * @usage Do not nest a Dialog inside another Dialog.
 */
export function DialogRoot(props: DialogProps) {
  return <div>{props.trigger}{props.children}{props.footer}</div>
}

export const Dialog = Object.assign(DialogRoot, { Close: DialogClose })
`,
    },
    {
      name: 'Tooltip',
      category: 'Overlays',
      code: `import type { ReactNode } from 'react'
import type { Align } from './shared-types'

export interface TooltipProps {
  /** Tooltip text content. */
  content: string
  /** Placement alignment. */
  align?: Align
  children: ReactNode
}

/**
 * Floating hint shown on hover or focus.
 * @category Overlays
 */
export function Tooltip(props: TooltipProps) {
  return <span>{props.children}</span>
}
`,
    },
    {
      name: 'Card',
      category: 'Layout',
      code: `import type { ReactNode } from 'react'

export interface CardProps {
  /** Optional header slot. */
  header?: ReactNode
  /** Optional footer slot. */
  footer?: ReactNode
  /** Elevation level. */
  elevated?: boolean
  children: ReactNode
}

/**
 * Raised surface container for grouping related content.
 * @category Layout
 */
export function Card(props: CardProps) {
  return <section>{props.header}{props.children}{props.footer}</section>
}
`,
    },
  ]

  const barrelExports = []

  for (const comp of coreComponents) {
    writeFile(path.join(dir, `src/components/${comp.name}.tsx`), comp.code)
    barrelExports.push(`export * from './${comp.name}'`)
  }

  const categories = [
    'Actions',
    'Forms',
    'Overlays',
    'Layout',
    'Navigation',
    'Data Display',
    'Feedback',
  ]
  const extraCount = Math.max(0, targetComponents - coreComponents.length)

  for (let i = 0; i < extraCount; i++) {
    const name = `Component${String(i + 1).padStart(3, '0')}`
    const category = categories[i % categories.length]
    const deprecated = i % 15 === 14 ? '\n * @deprecated Use the v2 replacement component.' : ''
    const code = `import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import type { Align, CommonInteractiveProps, Intent, Size } from './shared-types'

export interface ${name}Props extends ComponentPropsWithoutRef<'div'>, CommonInteractiveProps {
  /** Display title for ${name}. */
  title?: string
  /** Optional alignment override. */
  align?: Align
  /** Secondary intent accent. */
  accent?: Intent
  /** Spacing density override. */
  padding?: Size
  /** Optional slot content. */
  accessory?: ReactNode
  children?: ReactNode
}

/**
 * Synthetic ${category.toLowerCase()} component #${i + 1}.
 * @category ${category}${deprecated}
 * @usage Compose inside \`Card\` or page layout regions.
 * @example <${name} size="md">Content</${name}>
 */
export function ${name}(props: ${name}Props) {
  return <div>{props.accessory}{props.children}</div>
}
`
    writeFile(path.join(dir, `src/components/${name}.tsx`), code)
    barrelExports.push(`export * from './${name}'`)
  }

  writeFile(path.join(dir, 'src/components/index.ts'), `${barrelExports.join('\n')}\n`)

  // Guides
  writeFile(
    path.join(dir, 'guides/getting-started.md'),
    `---
title: Getting Started
category: Foundations
description: How to install and use the synthetic benchmark design system.
---

# Getting Started

Import components from \`@/components\` and prefer semantic system tokens over raw values.
`,
  )
  writeFile(
    path.join(dir, 'guides/tokens.md'),
    `---
title: Token Architecture
category: Foundations
description: Reference, system, and component token layers.
---

# Token Architecture

Reference tokens define raw palettes. System tokens map them to semantic roles across themes.
`,
  )

  // Composition patterns
  writeFile(
    path.join(dir, 'patterns/composition.pattern.ts'),
    `import { definePattern } from 'recontent'

export const overlayPattern = definePattern({
  id: 'overlay-composition',
  name: 'Overlay Composition',
  category: 'overlay',
  status: 'recommended',
  description: 'Enforces Dialog and Tooltip composition rules.',
  anatomy: {
    slot: 'root',
    component: 'Dialog',
    severity: 'warning',
    children: [
      {
        slot: 'trigger',
        component: 'Button',
        inProp: 'trigger',
        cardinality: '0..1',
        depth: 'immediate',
        strictSlots: true,
      },
      {
        slot: 'close',
        component: 'Dialog.Close',
        inProp: 'footer',
        cardinality: '0..*',
        depth: 'descendant',
      },
    ],
  },
  rules: [
    {
      id: 'no-nested-dialog',
      severity: 'error',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
      message: 'Do not nest a Dialog inside another Dialog.',
    },
    {
      id: 'dialog-close-requires-dialog',
      severity: 'error',
      when: 'Dialog.Close',
      assert: { kind: 'requiresAncestor', match: 'Dialog' },
      message: 'Dialog.Close must be rendered inside a Dialog.',
    },
    {
      id: 'no-nested-tooltip',
      severity: 'error',
      when: 'Tooltip',
      assert: { kind: 'forbidsDescendant', match: 'Tooltip' },
      message: 'Do not nest a Tooltip inside another Tooltip.',
    },
    {
      id: 'dialog-footer-single-primary',
      severity: 'warning',
      when: 'Dialog',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
        max: 1,
        inProp: 'footer',
        stopAt: ['Dialog'],
      },
      message: 'Dialog footer should contain at most one primary or destructive Button.',
    },
  ],
})

export const stylingPattern = definePattern({
  id: 'styling-guardrails',
  name: 'Styling Guardrails',
  category: 'action',
  status: 'required',
  description: 'Prevents raw HTML controls, hardcoded styles, and unknown CSS variables.',
  rules: [
    {
      id: 'no-raw-html',
      severity: 'warning',
      assert: {
        kind: 'noRawHtml',
        tags: { button: 'Button', input: 'Input', select: 'Select', textarea: 'Textarea' },
      },
      message: 'Use design system components instead of raw <{tag}> elements.',
    },
    {
      id: 'token-only-styles',
      severity: 'warning',
      assert: {
        kind: 'tokenOnlyStyles',
        properties: ['color', 'background', 'spacing', 'radius', 'typography', 'shadow', 'border'],
      },
      message: 'Avoid hardcoded style values; use design system tokens instead.',
    },
    {
      id: 'valid-tokens',
      severity: 'error',
      assert: { kind: 'validTokens', checkDeprecated: true },
      message: 'Use valid, non-deprecated design system CSS custom properties.',
    },
  ],
})
`,
  )

  // Scale token counts across ref (~45%), system (~35%), components (~20%)
  const refColorScaleCount = Math.max(4, Math.floor((targetTokens * 0.35) / 12))
  const refDimCount = Math.max(12, Math.floor(targetTokens * 0.1))
  const sysColorCount = Math.max(16, Math.floor(targetTokens * 0.2))
  const sysDimCount = Math.max(10, Math.floor(targetTokens * 0.1))
  const compTokenCount = Math.max(12, Math.floor(targetTokens * 0.2))

  const extraPalettes = []

  for (let i = 0; i < refColorScaleCount; i++) {
    extraPalettes.push(`    palette${i}: tokens.generateColorScale({ base: '${hexColor(rng)}' }),`)
  }

  const refDims = []

  for (let i = 0; i < refDimCount; i++) {
    refDims.push(`    s${i}: '${(i + 1) * 2}px',`)
  }

  const sysColors = []
  const darkSysColors = []

  for (let i = 0; i < sysColorCount; i++) {
    const pal = `palette${i % refColorScaleCount}`
    const step = (i % 10) + 2
    const dep = i % 20 === 19 ? `.deprecate('Use surface${i - 1} instead.')` : ''
    sysColors.push(`    surface${i}: ref.color.${pal}[${step}]${dep},`)

    if (i % 3 === 0) {
      darkSysColors.push(`        surface${i}: ref.color.${pal}[${13 - step}],`)
    }
  }

  const sysDims = []
  const compactDims = []

  for (let i = 0; i < sysDimCount; i++) {
    const refIdx = i % refDimCount
    sysDims.push(`    gap${i}: ref.space.s${refIdx},`)

    if (i % 2 === 0) {
      compactDims.push(`      gap${i}: ref.space.s${Math.max(0, refIdx - 1)},`)
    }
  }

  const compEntries = []

  for (let i = 0; i < compTokenCount; i++) {
    const sysIdx = i % sysColorCount
    const dimIdx = i % sysDimCount
    compEntries.push(
      `  slot${i}: { bg: system.colors.surface${sysIdx}, pad: system.spacing.gap${dimIdx} },`,
    )
  }

  const densityThemeBlock = densityAxis
    ? `
const compact = defineTheme(system, {
  spacing: {
${compactDims.join('\n')}
  },
})
`
    : ''

  const densityAxisEntry = densityAxis
    ? `
    density: defineThemeAxis({
      default: 'comfortable',
      description: 'Spacing density.',
      contexts: { compact },
    }),`
    : ''

  writeFile(
    path.join(dir, 'recontent.config.ts'),
    `import {
  defineComponentTokens,
  defineConfig,
  definePatterns,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from 'recontent'
import {
  contrast,
  css,
  designMd,
  docs,
  dtcg,
  inspect,
  tailwind,
  typescript,
} from 'recontent/plugins'

import { overlayPattern, stylingPattern } from './patterns/composition.pattern'

const ref = defineReferenceTokens({
  color: {
    gray: tokens.colorScale({
      0: tokens.color('#ffffff'),
      50: tokens.color('#fafafa'),
      100: tokens.color('#f4f4f5'),
      200: tokens.color('#e4e4e7'),
      300: tokens.color('#d4d4d8'),
      400: tokens.color('#a1a1aa'),
      500: tokens.color('#71717a'),
      600: tokens.color('#52525b'),
      700: tokens.color('#3f3f46'),
      800: tokens.color('#27272a'),
      900: tokens.color('#18181b'),
      950: tokens.color('#09090b'),
    }),
    indigo: tokens.generateColorScale({ base: '#4f46e5' }),
    teal: tokens.generateColorScale({ base: '#0f766e' }),
    rose: tokens.generateColorScale({ base: '#e11d48' }),
    shadow: tokens.color('#09090b').alpha(0.08),
${extraPalettes.join('\n')}
  },
  space: tokens.dimensionScale({
${refDims.join('\n')}
  }),
  radius: tokens.dimensionScale({
    sm: '4px',
    md: '6px',
    lg: '8px',
    xl: '12px',
  }),
  fontFamily: {
    sans: tokens.fontFamily('Inter, ui-sans-serif, system-ui, sans-serif'),
    mono: tokens.fontFamily('"JetBrains Mono", ui-monospace, monospace'),
  },
})

const system = defineSystemTokens({
  colors: {
    background: ref.color.gray[0],
    foreground: ref.color.gray[950],
    card: ref.color.gray[0],
    cardForeground: ref.color.gray[950],
    primary: ref.color.indigo[9],
    primaryForeground: ref.color.gray[0],
    muted: ref.color.gray[100],
    mutedForeground: ref.color.gray[600],
    border: ref.color.gray[200],
    deprecatedBg: ref.color.gray[100].deprecate('Use system.colors.muted instead.'),
${sysColors.join('\n')}
  },
  spacing: {
${sysDims.join('\n')}
  },
  radius: {
    sm: ref.radius.sm,
    md: ref.radius.md,
    lg: ref.radius.lg,
    xl: ref.radius.xl,
  },
  fontFamily: {
    sans: ref.fontFamily.sans,
    mono: ref.fontFamily.mono,
  },
  typography: tokens.typographyScale({
    heading: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '1.25rem',
      fontWeight: 'semibold',
      lineHeight: 1.3,
    },
    body: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '0.875rem',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
    caption: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '0.75rem',
      fontWeight: 'regular',
      lineHeight: 1.4,
    },
  }),
  shadow: tokens.shadowScale({
    sm: { color: ref.color.shadow, offsetX: '0px', offsetY: '1px', blur: '3px', spread: '0px' },
    md: [
      { color: ref.color.shadow, offsetX: '0px', offsetY: '4px', blur: '12px', spread: '-2px' },
      { color: ref.color.shadow, offsetX: '0px', offsetY: '2px', blur: '4px', spread: '-2px' },
    ],
  }),
  motion: {
    fast: tokens.duration('150ms'),
    normal: tokens.duration('200ms'),
    standard: tokens.cubicBezier([0.2, 0, 0, 1]),
  },
})

const components = defineComponentTokens({
${compEntries.join('\n')}
})

const dark = defineTheme(
  { ref, system },
  {
    ref: { color: { shadow: tokens.color('#000000').alpha(0.4) } },
    system: {
      colors: {
        background: ref.color.gray[950],
        foreground: ref.color.gray[50],
        card: ref.color.gray[900],
        cardForeground: ref.color.gray[50],
        muted: ref.color.gray[800],
        mutedForeground: ref.color.gray[400],
        border: ref.color.gray[800],
${darkSysColors.join('\n')}
      },
    },
  },
)

const teal = defineTheme(system, {
  colors: { primary: ref.color.teal[9] },
})

const rose = defineTheme(system, {
  colors: { primary: ref.color.rose[10] },
})
${densityThemeBlock}
export default defineConfig({
  tokens: { ref, system, components },
  themes: {
    mode: defineThemeAxis({
      default: 'light',
      description: 'Light or dark color scheme.',
      contexts: { dark },
    }),
    brand: defineThemeAxis({
      default: 'indigo',
      description: 'Brand accent hue.',
      contexts: { teal, rose },
    }),${densityAxisEntry}
  },
  introspection: { entry: 'src/components/index.ts', importPath: '@/components' },
  guides: 'guides',
  patterns: definePatterns({
    patterns: [overlayPattern, stylingPattern],
    unwrapComponents: ['Tooltip'],
    boundaryComponents: ['Dialog'],
  }),
  plugins: [
    contrast({
      rules: [
        { foreground: system.colors.foreground, background: system.colors.background },
        { foreground: system.colors.cardForeground, background: system.colors.card },
        { foreground: system.colors.mutedForeground, background: system.colors.background },
        { foreground: system.colors.primaryForeground, background: system.colors.primary },
      ],
    }),
    css({ outDir: 'dist/css' }),
    tailwind({
      outDir: 'dist/tailwind',
      theme: {
        color: system.colors,
        radius: system.radius,
        font: system.fontFamily,
        text: system.typography,
        shadow: system.shadow,
      },
    }),
    typescript({ outDir: 'dist/ts' }),
    dtcg({ outDir: 'dist/dtcg' }),
    docs({ outDir: 'dist/docs', title: 'Synthetic DS' }),
    designMd({ outDir: 'dist/docs', title: 'Synthetic DS' }),
    inspect({ outDir: 'dist' }),
  ],
})
`,
  )

  return { dir }
}

/**
 * Generates a deterministic synthetic consumer React/TSX + CSS codebase scaled to `files`.
 * Builds a small DS snapshot into `ds-snapshot.json`, creates shared wrappers + barrel,
 * feature screens with deterministic seeded violations (~10%), and CSS files (~15%),
 * and initializes a local git repo so `--affected` runs real git diff cleanly.
 */
export async function generateConsumerApp(dir, options = {}) {
  const { files: targetFiles = 200, seed = 0x2002 } = options
  const rng = createRng(seed)

  mkdirSync(dir, { recursive: true })
  linkWorkspaceNodeModules(dir)

  // Generate a compact DS in a subfolder and build its snapshot once, then copy snapshot & remove DS dir
  const dsDir = path.join(dir, '.ds-build')
  generateDesignSystem(dsDir, { tokens: 250, components: 12, densityAxis: false, seed: seed + 1 })
  await runTimedOnce(process.execPath, [BIN_PATH, 'build', '--no-cache'], {
    cwd: dsDir,
    measureRss: false,
  })
  const snapshotSrc = path.join(dsDir, 'dist/recontent.json')
  const snapshotDest = path.join(dir, 'ds-snapshot.json')
  execFileSync('cp', [snapshotSrc, snapshotDest])
  execFileSync('rm', ['-rf', dsDir])

  writeFile(
    path.join(dir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          paths: {
            '@/wrappers': ['./src/wrappers/index.ts'],
            '@/wrappers/*': ['./src/wrappers/*'],
          },
        },
        include: ['src/**/*'],
      },
      null,
      2,
    )}\n`,
  )

  // Shared local wrappers + barrel (exercises cross-file inlining & import graph)
  const wrapperNames = ['PrimaryButton', 'AppDialog', 'FieldWrapper', 'InfoCard', 'ActionBar']
  writeFile(
    path.join(dir, 'src/wrappers/PrimaryButton.tsx'),
    `import { Button } from '@/components'

export function PrimaryButton({ label, onClick }: { label: string; onClick?: () => void }) {
  return <Button variant="primary" onClick={onClick}>{label}</Button>
}
`,
  )
  writeFile(
    path.join(dir, 'src/wrappers/AppDialog.tsx'),
    `import type { ReactNode } from 'react'
import { Button, Dialog } from '@/components'

export function AppDialog({
  title,
  triggerLabel,
  children,
}: {
  title: string
  triggerLabel: string
  children: ReactNode
}) {
  return (
    <Dialog
      title={title}
      trigger={<Button variant="secondary">{triggerLabel}</Button>}
      footer={<Dialog.Close label="Done" />}
    >
      {children}
    </Dialog>
  )
}
`,
  )
  writeFile(
    path.join(dir, 'src/wrappers/FieldWrapper.tsx'),
    `import { FormField, Input } from '@/components'

export function FieldWrapper({ label, name }: { label: string; name: string }) {
  return (
    <FormField label={label} required>
      <Input name={name} />
    </FormField>
  )
}
`,
  )
  writeFile(
    path.join(dir, 'src/wrappers/InfoCard.tsx'),
    `import type { ReactNode } from 'react'
import { Card, Tooltip } from '@/components'

export function InfoCard({ heading, tip, children }: { heading: string; tip: string; children: ReactNode }) {
  return (
    <Card header={<Tooltip content={tip}><span>{heading}</span></Tooltip>}>
      {children}
    </Card>
  )
}
`,
  )
  writeFile(
    path.join(dir, 'src/wrappers/ActionBar.tsx'),
    `import { Button } from '@/components'

export function ActionBar({ onSave, onCancel }: { onSave?: () => void; onCancel?: () => void }) {
  return (
    <div>
      <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      <Button variant="primary" onClick={onSave}>Save</Button>
    </div>
  )
}
`,
  )
  writeFile(
    path.join(dir, 'src/wrappers/index.ts'),
    `${wrapperNames.map((n) => `export { ${n} } from './${n}'`).join('\n')}\n`,
  )

  const cssTarget = Math.max(1, Math.round(targetFiles * 0.15))
  const tsxTarget = Math.max(1, targetFiles - cssTarget - wrapperNames.length - 1)
  const filesPerFeature = 25

  let leafFileRel = ''
  let seededViolations = 0

  for (let i = 0; i < tsxTarget; i++) {
    const featureIdx = Math.floor(i / filesPerFeature)
    const relPath = `src/features/feature-${String(featureIdx).padStart(3, '0')}/Screen${String(i).padStart(4, '0')}.tsx`

    if (i === tsxTarget - 1) {
      leafFileRel = relPath
    }

    const roll = rng()
    const hasViolation = i % 10 === 0
    const hasIgnore = i % 37 === 5
    const usesBarrel = roll > 0.35
    const importLine = usesBarrel
      ? `import { ActionBar, AppDialog, FieldWrapper, InfoCard, PrimaryButton } from '@/wrappers'`
      : `import { AppDialog } from '../../wrappers/AppDialog'\nimport { PrimaryButton } from '../../wrappers/PrimaryButton'`

    let violationSnippet = ''

    if (hasViolation) {
      seededViolations++
      const kind = (i / 10) % 5

      if (kind === 0) {
        violationSnippet = `      <button type="button" onClick={() => {}}>Raw button ${i}</button>`
      } else if (kind === 1) {
        violationSnippet = `      <Dialog title="Outer ${i}"><Dialog title="Nested ${i}"><span>Nested</span></Dialog></Dialog>`
      } else if (kind === 2) {
        violationSnippet = `      <Dialog.Close label="Orphan close ${i}" />`
      } else if (kind === 3) {
        violationSnippet = `      <div style={{ color: '#ff0000', padding: '13px' }}>Hardcoded ${i}</div>`
      } else {
        violationSnippet = `      <div style={{ background: 'var(--system-colors-nonexistent-token)' }}>Unknown var ${i}</div>`
      }
    }

    const ignoreSnippet = hasIgnore
      ? `      {/* recontent-ignore-next-line no-raw-html -- intentional native trigger */}\n      <button type="button">Ignored ${i}</button>`
      : ''

    const bodyExtra = usesBarrel
      ? `      <InfoCard heading="Feature ${featureIdx}" tip="Helpful tip ${i}">
        <FieldWrapper label="Email ${i}" name="email-${i}" />
        <ActionBar />
      </InfoCard>`
      : `      <Card>
        <Tooltip content="Quick hint ${i}">
          <PrimaryButton label="Submit ${i}" />
        </Tooltip>
      </Card>`

    const content = `import { Button, Card, Dialog, Tooltip } from '@/components'
${importLine}

export function Screen${i}() {
  return (
    <main>
      <AppDialog title="Edit item ${i}" triggerLabel="Open ${i}">
        <p>Editing record #${i} in feature ${featureIdx}.</p>
      </AppDialog>
${bodyExtra}
      <Button variant="outline">Secondary ${i}</Button>
${violationSnippet}
${ignoreSnippet}
    </main>
  )
}
`
    writeFile(path.join(dir, relPath), content)
  }

  // Stylesheets (~15% of files)
  const validVars = [
    '--system-colors-background',
    '--system-colors-foreground',
    '--system-colors-primary',
    '--system-colors-muted',
    '--system-colors-border',
  ]

  for (let i = 0; i < cssTarget; i++) {
    const featureIdx = Math.floor(i / 5)
    const relPath = `src/features/feature-${String(featureIdx).padStart(3, '0')}/styles-${String(i).padStart(3, '0')}.css`
    const hasCssViolation = i % 7 === 0

    if (hasCssViolation) {
      seededViolations++
    }

    const v1 = pick(rng, validVars)
    const v2 = pick(rng, validVars)
    const badRule = hasCssViolation
      ? `
.screen-${i}-bad {
  color: var(--system-colors-does-not-exist);
  background: var(--system-colors-deprecated-bg);
  border-color: #123456;
}
`
      : ''

    writeFile(
      path.join(dir, relPath),
      `.screen-${i} {
  background: var(${v1});
  color: var(${v2});
}
${badRule}`,
    )
  }

  // Initialize git repo for `--affected` benchmarks
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'bench@recontent.local'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Recontent Bench'], { cwd: dir })
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir })
  execFileSync('git', ['add', '.'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '--no-gpg-sign', '-m', 'initial synthetic app'], {
    cwd: dir,
  })

  return {
    dir,
    snapshotPath: snapshotDest,
    leafFileRel,
    wrapperFileRel: 'src/wrappers/PrimaryButton.tsx',
    seededViolations,
  }
}

// Standalone CLI mode: `node tasks/benchmark/generate.mjs <dir> --kind ds|app ...`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const outDir = args.find((a) => !a.startsWith('-'))

  if (!outDir) {
    console.error(
      'Usage: node tasks/benchmark/generate.mjs <dir> [--kind ds|app] [--tokens N] [--components N] [--files N]',
    )
    process.exit(1)
  }

  function flagVal(flag, fallback) {
    const idx = args.indexOf(flag)

    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
  }

  const kind = flagVal('--kind', 'ds')
  const resolved = path.resolve(outDir)

  if (kind === 'ds') {
    const tokens = Number.parseInt(flagVal('--tokens', '1000'), 10)
    const components = Number.parseInt(flagVal('--components', '100'), 10)
    generateDesignSystem(resolved, { tokens, components })
    console.log(
      `Generated synthetic DS (${tokens} tokens, ${components} components) at ${resolved}`,
    )
  } else {
    const files = Number.parseInt(flagVal('--files', '200'), 10)
    const res = await generateConsumerApp(resolved, { files })
    console.log(
      `Generated synthetic consumer app (${files} files, ${res.seededViolations} seeded violations) at ${resolved}`,
    )
  }
}
