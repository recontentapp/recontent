import type { ColorValue, TokenLayer, TokenType } from '@recontentapp/core'

export type SerializedTokenEntry = {
  key: string
  layer: TokenLayer
  path: string[]
  type: TokenType
  /** Raw token $value (serialized JSON-safe). */
  value: unknown
  /** Resolved CSS string value for display and live preview. */
  cssValue: string
  /** Hex string when type === 'color'. */
  hex?: string
  /** OKLCH tuple [l, c, h] when type === 'color'. */
  oklch?: [number, number, number]
  /** Whether the color exceeds the sRGB gamut (for OKLCH scale gamut indicators). */
  outOfSrgbGamut?: boolean
  /** Direct alias target path if this token is an alias. */
  alias?: string[]
  /** Full resolved alias chain (starting at this token key, ending at terminal key). */
  aliasChain: string[]
  /** Dotted keys of tokens that directly depend on this token (from buildReverseAliasIndex). */
  usedBy: string[]
  /** Scale group name if part of a scale. */
  scaleName?: string
  /** Step key if part of a scale. */
  scaleStep?: string
  /** Whether this token can be losslessly patched in recontent.config.ts. */
  patchable: boolean
  /** 1-based source line in recontent.config.ts when known. */
  line?: number
}

export type SerializedColorScale = {
  /** Dotted prefix path of the scale (e.g. `"ref.color.brand"`). */
  key: string
  name: string
  base: string
  appearance: 'light' | 'dark'
  background?: string
  neutral: boolean
  patchable: boolean
  line?: number
  steps: {
    step: string
    tokenKey: string
    hex: string
    cssValue: string
    outOfSrgbGamut: boolean
  }[]
}

type SerializedThemeOverrideEntry = {
  tokenKey: string
  type: TokenType
  cssValue: string
  hex?: string
  alias?: string[]
  patchable: boolean
  line?: number
}

type SerializedThemeContext = {
  name: string
  overrides: SerializedThemeOverrideEntry[]
}

export type SerializedThemeAxis = {
  name: string
  default: string
  contexts: SerializedThemeContext[]
}

export type SerializedContrastPair = {
  ruleIndex: number
  foreground: string
  background: string
  fgHex: string
  bgHex: string
  fgColor: ColorValue
  bgColor: ColorValue
  themeId: string
  where: string
  ratio: number | null
  min: number
  severity: 'error' | 'warning'
  passed: boolean
  translucentBackground: boolean
}

export type PlaygroundDiagnostic = {
  severity: 'error' | 'warning'
  source: 'ts' | 'recontent' | 'contrast' | 'runtime'
  message: string
  line?: number
  col?: number
  endCol?: number
  path?: string[]
}

export type AstRange = {
  start: number
  end: number
  line: number
  raw: string
}

export type AstPatchEntry = {
  key: string
  kind: 'literal' | 'alias' | 'scale-option' | 'theme-override' | 'readonly'
  start: number
  end: number
  line: number
  raw: string
  /** For `tokens.generateColorScale({ ... })`, tracks individual option ranges and closing brace position. */
  scaleOptions?: {
    objectEnd: number
    hasProperties: boolean
    options: Record<string, AstRange>
  }
}

export type AstPatchRequest =
  | { kind: 'literal'; key: string; value: string | number }
  | { kind: 'alias'; key: string; targetPath: string[] }
  | {
      kind: 'scale-option'
      key: string
      option: 'base' | 'appearance' | 'background' | 'neutral'
      value: string | boolean
    }
  | {
      kind: 'theme-override-literal'
      themeKey: string
      tokenKey: string
      value: string | number
    }
  | {
      kind: 'theme-override-alias'
      themeKey: string
      tokenKey: string
      targetPath: string[]
    }

export type EmittedFileEntry = {
  path: string
  content: string
}

export type EvaluationResult = {
  ok: boolean
  tokens: SerializedTokenEntry[]
  colorScales: SerializedColorScale[]
  themes: SerializedThemeAxis[]
  contrastPairs: SerializedContrastPair[]
  diagnostics: PlaygroundDiagnostic[]
  emittedFiles: EmittedFileEntry[]
  /** Live CSS variables for the Mini App Preview. */
  previewCss: string
  themeSelectorMode: 'class' | 'attribute'
  themeAttribute: string
  cssPrefix: string
  astPatchMap: Record<string, AstPatchEntry>
  durationMs: number
}

export type TsCompletionItem = {
  label: string
  kind: string
  detail?: string
}

export type TsHoverInfo = {
  text: string
  from: number
  to: number
}
