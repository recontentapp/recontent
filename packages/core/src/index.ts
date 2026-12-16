// Edge- and browser-safe entrypoint (zero node:*, typescript, or jiti imports).

export {
  compositeSrgbOver,
  parseColorString,
  parseHexColor,
  srgbToHex,
  wcagContrastRatio,
  type ContrastColorInput,
  type SrgbColor,
} from './color/contrast.js'
export {
  contrastRatio,
  evaluateContrastRules,
  relevantAxesForColor,
  type ContrastEvaluationResult,
  type ContrastPairResult,
  type ContrastRule,
  type ResolvedContrastColor,
} from './color/contrast-rules.js'
export {
  colorLuminance,
  fitOklchToSrgb,
  relativeLuminance,
  toOklch,
  toSrgb,
  toSrgbHex,
} from './color/convert.js'
export { parseCssColor, type ParsedCssColor } from './color/parse.js'
export {
  generateScale,
  SCALE_STEPS,
  type GeneratedScale,
  type GenerateScaleOptions,
} from './color/scale.js'
export {
  COLOR_SPACES,
  componentRanges,
  isColorSpace,
  type ColorSpace,
  type Component,
  type ComponentRange,
} from './color/spaces.js'

export type { Config } from './config/types.js'
export {
  generateDesignMdFiles,
  renderDesignMdFromSnapshot,
  type DesignMdPluginOptions,
  type DesignMdSnapshotOptions,
} from './design-md.js'

export {
  groupGuidesByCategory,
  parseGuideMarkdown,
  sortGuides,
  type GuideInfo,
  type GuidesConfigInput,
  type GuideWarning,
  type NormalizedGuidesConfig,
} from './guides/model.js'
export { renderGuideMarkdown } from './guides/markdown.js'
export {
  closestMatches,
  parseThemeSpec,
  SEARCH_SCOPES,
  searchSnapshot,
  selectComponents,
  selectGuides,
  selectTokens,
  selectTypes,
  TOKEN_LAYERS,
  TOKEN_TYPES,
  type Hit,
  type ParsedThemeSpec,
  type SearchResult,
  type SearchScope,
  type Selection,
  type TokenQuery,
} from './inspect/select.js'

export {
  groupByCategory,
  propCount,
  renderComponentMarkdown,
  renderTypeMarkdown,
  type Brevity,
  type ComponentView,
  type TypeView,
} from './introspection/markdown.js'
export {
  activeTypeReferences,
  isComponentDocumented,
  typeClosure,
  type ComponentInfo,
  type Documentation,
  type ExampleInfo,
  type ExternalLink,
  type ImportPathConfig,
  type InheritedProps,
  type IntrospectionConfigInput,
  type IntrospectionEntry,
  type NormalizedIntrospectionConfig,
  type PropInfo,
  type TypeInfo,
  type TypeParameterInfo,
} from './introspection/model.js'

export { createLogger, type Logger, type LogLevel } from './logger.js'
export { code, deprecatedBullet, deprecationNotice, escapeText } from './markdown.js'

export {
  collectPluginAnnotations,
  emptyAnnotations,
  formatCssPrefixConflict,
} from './plugins/shared/annotations.js'
export type { GeneratorContext, OutputFile } from './plugins/shared/context.js'
export type {
  EmittedFile,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginContext,
  PluginDiagnostic,
  RecontentPlugin,
  ResolvedAnnotations,
  ThemeUsage,
  TokenUsage,
} from './plugins/types.js'

export {
  cssVarName,
  entryToDtcgNode,
  roundTo,
  serializeColorCss,
  serializeCompositeCss,
  serializeFontWeight,
  serializeValueCss,
  serializeValueDtcg,
  setNested,
  type GradientResolver,
  type MemberResolver,
} from './serialize/values.js'

export {
  buildToken,
  deprecation,
  resolveDocTokenValue,
  type DocToken,
  type SnapshotThemeAxis,
} from './snapshot/doc-token.js'
export {
  createSnapshot,
  numericCompare,
  SCHEMA_VERSION,
  toSnapshotThemes,
  validateSnapshot,
  type Introspected,
  type Snapshot,
} from './snapshot/types.js'

export {
  aliasChain,
  CircularAliasError,
  diagnoseRegistry,
  getEntry,
  resolveEntryValue,
  resolveValue,
  terminalEntry,
  themeCombinations,
  themedEntry,
  walkAliasChain,
  type ThemeCombination,
} from './token-model/alias.js'
export {
  compositeMembers,
  expandedMembers,
  isCompositeType,
  isExpandedComposite,
  type CompositeMember,
  type CompositeTokenType,
  type ExpandedCompositeType,
  type ExpandedMember,
} from './token-model/composite.js'
export {
  isRawToken,
  isStampedToken,
  isTokenGroup,
  isTokenLeaf,
  isTokenScale,
  pathKey,
} from './token-model/guards.js'
export type {
  RawToken,
  ScaleBinding,
  StampedToken,
  TokenBinding,
  TokenGroup,
  TokenGroupKey,
  TokenLayer,
  TokenMetadata,
  TokenNode,
  TokenScale,
  TokenTree,
} from './token-model/model.js'
export {
  buildReverseAliasIndex,
  type ReverseAliasIndex,
  type ReverseAliasReference,
} from './token-model/reverse-alias.js'
export {
  resolveTokenTarget,
  type ColorTarget,
  type ResolvedTokenTarget,
  type TokenTarget,
} from './token-model/token-target.js'
export type {
  ThemeAxis,
  ThemeOverride,
  ThemeSelection,
  ThemeValue,
  TokenDiagnostic,
  TokenEntry,
  TokenGroupMetadata,
  TokenGroups,
  TokenRegistry,
  TokenScaleMetadata,
} from './token-model/registry.js'
export {
  FONT_WEIGHT_NUMERIC,
  type BorderValue,
  type ColorValue,
  type CubicBezierValue,
  type DimensionValue,
  type DurationValue,
  type FontFamilyValue,
  type FontWeightName,
  type FontWeightValue,
  type GradientValue,
  type NumberValue,
  type ShadowLayer,
  type ShadowValue,
  type StrokeStyleName,
  type StrokeStyleValue,
  type TokenMember,
  type TokenType,
  type TokenTypeMap,
  type TransitionValue,
  type TypographyValue,
} from './token-model/values.js'
