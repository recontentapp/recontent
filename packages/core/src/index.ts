// Edge- and browser-safe entrypoint (zero node:*, typescript, jiti, or oxc-parser imports).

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
} from './token-model/contrast-rules.js'
export {
  colorLuminance,
  fitOklchToSrgb,
  relativeLuminance,
  toOklab,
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

export {
  BUNDLE_STYLING_MODES,
  type BundleAppShellConfig,
  type BundleConfig,
  type BundleIgnoreWarningRule,
  type BundleResolveConfig,
  type BundleSetupAction,
  type BundleStateDefinition,
  type BundleStorybookConfig,
  type BundleStylingMode,
  type BundleThemeStrategy,
} from './config/bundle.js'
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
  findNearestTokens,
  parseThemeSpec,
  patternMatchesComponentName,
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
  type NearestTokenHit,
  type ParsedThemeSpec,
  type SearchResult,
  type SearchScope,
  type Selection,
  type TokenQuery,
} from './inspect/select.js'

export {
  definePattern,
  formatSelectorBrief,
  type DSComponentName,
  type PropConstraintInput,
  type UntypedAncestorConditionInput,
  type UntypedChildPatternNodeInput,
  type UntypedMultiRulePatternInput,
  type UntypedNodeSelectorInput,
  type UntypedPatternInput,
  type UntypedPatternNodeInput,
  type UntypedPatternRuleAssertionInput,
  type UntypedPatternRuleInput,
  type UntypedRuleConditionInput,
  type UntypedSingleRulePatternInput,
} from './patterns/spec/authoring.js'
export {
  createPatternHelpers,
  forbidComponents,
  noNesting,
  rawHtml,
  requireAncestor,
  token,
  type DefinePatternHelper,
  type ForbidComponentEntryOptions,
  type ForbidComponentsPatternHelper,
  type ForbidComponentsPatternOptions,
  type NoNestingEntry,
  type NoNestingPatternHelper,
  type NoNestingPatternOptions,
  type PatternHelpers,
  type PresetPatternOptions,
  type RawHtmlPatternHelper,
  type RawHtmlPatternOptions,
  type RequireAncestorEntryOptions,
  type RequireAncestorPatternHelper,
  type RequireAncestorPatternOptions,
  type TokenInlineStylesOptions,
  type TokenPatternOptions,
  type TokenValidTokensOptions,
} from './patterns/spec/presets.js'
export {
  evaluatePatterns,
  sortFindings,
  type EvaluatePatternsOptions,
} from './patterns/evaluate/index.js'
export {
  extractCompositionFromFiles,
  type ExtractCompositionFromFilesOptions,
  type ExtractionDiagnostics,
  type ExtractionResult,
} from './patterns/extract/extract-tsx.js'
export type { DsComponentImport, DsImportRoot } from './patterns/extract/ds-identity.js'
export type {
  OxcEcmaScriptModule,
  OxcParseOptions,
  OxcParseResult,
  OxcParseSync,
} from './patterns/extract/parser-types.js'
export type { FileImportScan } from './patterns/extract/scan-imports.js'
export { compileGlob } from './patterns/spec/glob.js'
export {
  applyInlineIgnores,
  type IgnoreDirective,
  type IgnoreDirectiveKind,
  type UnusedDirectiveLevel,
} from './patterns/evaluate/ignore-directives.js'
export {
  collectPatternPropRequirements,
  validatePatternsAgainstComponents,
  type PatternPropRequirements,
  type PatternValidationDiagnostic,
} from './patterns/spec/cross-check.js'
export { formatAnatomySummary, renderPatternMarkdown } from './patterns/spec/render.js'
export {
  hasOwnedAnatomyChildren,
  resolveEffectiveAnatomyOwnedSeverity,
  resolveEffectiveAnatomySeverity,
  resolveEffectiveRuleSeverity,
} from './patterns/evaluate/rule-index.js'
export {
  isValidPatternSpec,
  resolvePatterns,
  validatePatternSpec,
} from './patterns/spec/validate.js'
export {
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  INLINE_STYLE_PROPERTIES,
  PATTERN_ASSERTION_KINDS,
  PATTERN_CATEGORIES,
  PATTERN_STATUSES,
  isAncestorConditionObject,
  patternNodeSelector,
  visitPatternRuleAssertions,
  type AnatomyMatchDepth,
  type AncestorCondition,
  type ChildMatchDepth,
  type CompositionNode,
  type ConformanceFinding,
  type ConformanceReport,
  type CoverageBreakdown,
  type CssVarReference,
  type ExtractedArrayProp,
  type ExtractedObjectProp,
  type ExtractedPropValue,
  type FindingFix,
  type InlineStyleOccurrence,
  type InlineStyleProperty,
  type NodeSelector,
  type NormalizedPatternsConfig,
  type PatternCategory,
  type PatternConfig,
  type PatternNode,
  type PatternRule,
  type PatternRuleAssertion,
  type PatternSeverityOverride,
  type PatternsConfigInput,
  type PatternSpec,
  type PatternStatus,
  type PropConstraint,
  type RelatedLocation,
  type ResolvedPatterns,
  type SkippedUnknownCheckSample,
  type RuleCondition,
} from './patterns/spec/model.js'
export { mergeExtendedPatterns, mergeExtendedSnapshot } from './snapshot/merge.js'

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
  hasDocumentedParent,
  inheritSubcomponentDocumentation,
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
  sortPlugins,
} from './plugins/annotations.js'
export type {
  EmittedFile,
  GeneratorContext,
  OutputFile,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginContext,
  PluginDiagnostic,
  RecontentPlugin,
  ResolvedAnnotations,
  ThemeUsage,
  TokenImport,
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
  withSnapshotBuildCache,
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
  TokenScaleKey,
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
