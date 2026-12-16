export { definePlugin, outputPlugin } from './factory.js'
export { runPlugins, type RunPluginsOptions, type RunPluginsResult } from './runner.js'
export {
  resolveTokenTarget,
  type ColorTarget,
  type ResolvedTokenTarget,
  type TokenTarget,
} from '@recontentapp/core'

export type {
  RecontentPlugin,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginContext,
  PluginDiagnostic,
  ResolvedAnnotations,
  ThemeUsage,
  TokenUsage,
  EmittedFile,
  OutputFile,
  GeneratorContext,
} from '@recontentapp/core'
export type {
  ComponentInfo,
  Documentation,
  ExampleInfo,
  ExternalLink,
  GuideInfo,
  PropInfo,
  TypeInfo,
  InheritedProps,
  TypeParameterInfo,
} from '@recontentapp/core'
export type { Logger } from '@recontentapp/core'
export type {
  ThemeAxis,
  ThemeOverride,
  ThemeSelection,
  ThemeValue,
  TokenEntry,
  TokenGroupMetadata,
  TokenGroups,
  TokenRegistry,
  TokenScaleMetadata,
} from '@recontentapp/core'
export type {
  ScaleBinding,
  TokenBinding,
  TokenLayer,
  TokenNode,
  TokenTree,
} from '@recontentapp/core'
export type {
  BorderValue,
  ColorValue,
  CubicBezierValue,
  DimensionValue,
  DurationValue,
  FontFamilyValue,
  FontWeightName,
  FontWeightValue,
  GradientValue,
  NumberValue,
  ShadowLayer,
  ShadowValue,
  StrokeStyleName,
  StrokeStyleValue,
  TokenMember,
  TokenType,
  TokenTypeMap,
  TransitionValue,
  TypographyValue,
} from '@recontentapp/core'
export type { DocToken, Snapshot, SnapshotThemeAxis, ThemeCombination } from '@recontentapp/core'

export { contrast, type ContrastPluginOptions } from './contrast.js'
export { css, type CssPluginOptions } from './css.js'
export { dtcg, type DtcgPluginOptions } from './dtcg.js'
export { inspect, type InspectPluginOptions } from './inspect.js'
export { designMD, type DesignMdPluginOptions } from './design-md.js'
export { docs, type DocsPluginOptions } from './docs/index.js'
export { vanillaExtract, type VanillaExtractPluginOptions } from './vanilla-extract/index.js'
export { typescript, type TypeScriptPluginOptions } from './typescript.js'
export { typescriptNative, type TypeScriptNativePluginOptions } from './typescript-native.js'
export { stylex, type StylexPluginOptions } from './stylex.js'
export { tailwind, type TailwindPluginOptions } from './tailwind.js'

// Curated plugin author toolkit
export {
  // Alias & theme resolution
  aliasChain,
  CircularAliasError,
  getEntry,
  resolveEntryValue,
  resolveValue,
  terminalEntry,
  themeCombinations,
  themedEntry,
  walkAliasChain,
  // Composites & guards
  compositeMembers,
  expandedMembers,
  isCompositeType,
  isExpandedComposite,
  isRawToken,
  isStampedToken,
  isTokenGroup,
  isTokenLeaf,
  isTokenScale,
  pathKey,
  // Serialization
  cssVarName,
  entryToDtcgNode,
  roundTo,
  serializeCompositeCss,
  serializeFontWeight,
  serializeValueCss,
  serializeValueDtcg,
  // Color & contrast math
  colorLuminance,
  compositeSrgbOver,
  fitOklchToSrgb,
  parseCssColor,
  parseHexColor,
  relativeLuminance,
  toOklch,
  toSrgb,
  toSrgbHex,
  wcagContrastRatio,
  // Introspection & snapshots
  activeTypeReferences,
  buildToken,
  collectPluginAnnotations,
  createSnapshot,
  groupByCategory,
  groupGuidesByCategory,
  typeClosure,
} from '@recontentapp/core'
