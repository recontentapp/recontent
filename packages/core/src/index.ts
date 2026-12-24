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
  selectPatterns,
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
  createPatternHelpers,
  definePattern,
  definePatterns,
  type DSComponentName,
  type PropConstraintInput,
  type TypedPatternConfigInput,
  type UntypedMultiRulePatternInput,
  type UntypedNodeSelectorInput,
  type UntypedPatternInput,
  type UntypedPatternNodeInput,
  type UntypedPatternRuleAssertionInput,
  type UntypedPatternRuleInput,
  type UntypedRuleConditionInput,
  type UntypedSingleRulePatternInput,
} from './patterns/authoring.js'
export {
  computeFindingFingerprint,
  evaluatePatterns,
  matchesSelector,
  sortFindings,
  type EvaluatePatternsOptions,
} from './patterns/evaluate.js'
export {
  formatTokenUsage,
  TokenMatcher,
  type CssVarCheckResult,
  type TokenMatch,
} from './patterns/token-matcher.js'
export { compileGlob, matchesGlobList } from './patterns/glob.js'
export {
  applyInlineIgnores,
  extractCssComments,
  parseIgnoreDirectivesFromComments,
  type CommentLike,
  type IgnoreDirective,
  type IgnoreDirectiveKind,
  type UnusedDirectiveLevel,
} from './patterns/ignore-directives.js'
export {
  collectPatternPropRequirements,
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  deriveRelatedComponents,
  formatAnatomySummary,
  INLINE_STYLE_PROPERTIES,
  isValidPatternId,
  isValidPatternSpec,
  PATTERN_ASSERTION_KINDS,
  PATTERN_CATEGORIES,
  PATTERN_STATUSES,
  renderPatternMarkdown,
  resolvePatterns,
  sortPatterns,
  validatePatternsAgainstComponents,
  validatePatternSpec,
  type ChildMatchDepth,
  type CompositionNode,
  type ConformanceFinding,
  type ConformanceReport,
  type CoverageBreakdown,
  type CssVarReference,
  type FindingFix,
  type InlineStyleOccurrence,
  type InlineStyleProperty,
  type NodeSelector,
  type NormalizedPatternsConfig,
  type PatternCategory,
  type PatternConfig,
  type PatternDismissalCategory,
  type PatternNode,
  type PatternPropRequirements,
  type PatternRule,
  type PatternRuleAssertion,
  type PatternSeverityOverride,
  type PatternsConfigInput,
  type PatternSpec,
  type PatternStatus,
  type PatternValidationDiagnostic,
  type PatternWarning,
  type PropConstraint,
  type ResolvedPatterns,
  type RuleCondition,
} from './patterns/model.js'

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
export { code, deprecatedBullet, deprecationNotice, escapeText, inlineCode } from './markdown.js'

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
