export { definePlugin, outputPlugin, type OutputPluginOptions } from './factory.js'
export {
  runPlugins,
  type RunDiagnostic,
  type RunPluginsOptions,
  type RunPluginsResult,
} from './runner.js'
export {
  resolveTokenTarget,
  type ColorTarget,
  type ResolvedTokenTarget,
  type TokenTarget,
} from '@recontentapp/core'

export type {
  Config,
  ContrastRule,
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
  PatternConfig,
  PatternNode,
  PatternRule,
  PatternRuleAssertion,
  PatternSeverityOverride,
  PatternSpec,
  PropInfo,
  TypeInfo,
  InheritedProps,
  TypeParameterInfo,
} from '@recontentapp/core'
export { createLogger, type Logger, type LogLevel } from '@recontentapp/core'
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
  RawToken,
  ScaleBinding,
  StampedToken,
  TokenBinding,
  TokenGroup,
  TokenLayer,
  TokenMetadata,
  TokenNode,
  TokenScale,
  TokenTree,
} from '@recontentapp/core'
export type {
  BorderValue,
  ColorValue,
  CompositeMember,
  CompositeTokenType,
  CubicBezierValue,
  DimensionValue,
  DurationValue,
  ExpandedCompositeType,
  ExpandedMember,
  FontFamilyValue,
  FontWeightName,
  FontWeightValue,
  GradientResolver,
  GradientValue,
  MemberResolver,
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
export { css, type CssGeneratorOptions, type CssPluginOptions } from './css.js'
export type { CssTypesOption } from './shared/css-types.js'
export { dtcg, type DtcgPluginOptions } from './dtcg.js'
export { inspect, type InspectPluginOptions } from './inspect.js'
export { designMd, type DesignMdPluginOptions } from './design-md.js'
export { docs, type DocsPluginOptions, type StorybookOptions } from './docs/index.js'
export { vanillaExtract, type VanillaExtractPluginOptions } from './vanilla-extract/index.js'
export { typescript, type TypeScriptPluginOptions } from './typescript.js'
export { typescriptNative, type TypeScriptNativePluginOptions } from './typescript-native.js'
export { stylex, type StylexPluginOptions } from './stylex.js'
export {
  tailwind,
  type TailwindPluginOptions,
  type TailwindThemeOptions,
  type ThemeNamespace,
} from './tailwind.js'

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
  serializeColorCss,
  serializeCompositeCss,
  serializeFontWeight,
  serializeValueCss,
  serializeValueDtcg,
  setNested,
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
  emptyAnnotations,
  formatCssPrefixConflict,
  groupByCategory,
  groupGuidesByCategory,
  typeClosure,
} from '@recontentapp/core'
