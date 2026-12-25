import { closestMatches } from '../../closest-matches.js'
import {
  INLINE_STYLE_PROPERTIES,
  NormalizedPatternsConfig,
  PATTERN_ASSERTION_KINDS,
  PATTERN_CATEGORIES,
  PATTERN_STATUSES,
  PatternConfig,
  PatternRuleAssertion,
  PatternSpec,
  ResolvedPatterns,
  deriveRelatedComponents,
  sortPatterns,
} from './model.js'

const PATTERN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function isValidPatternId(id: string): boolean {
  return PATTERN_ID_RE.test(id)
}

function suggestAssertionKind(kind: string): string {
  const suggestions = closestMatches(kind, PATTERN_ASSERTION_KINDS)

  return suggestions.length > 0
    ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
    : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatValueForDiagnostic(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(value)
  }

  if (value === undefined) {
    return 'undefined'
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }

  if (Array.isArray(value)) {
    return 'array'
  }

  return typeof value
}

function isPrimitiveLiteral(value: unknown): value is string | number | boolean {
  return (
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  )
}

function isNonEmptyStringOrStringArray(value: unknown): boolean {
  return (
    (typeof value === 'string' && value.trim() !== '') ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => typeof item === 'string' && item.trim() !== ''))
  )
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function validateOptionalStringArray(value: unknown, fieldPath: string): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    return `${fieldPath}: expected string[], got ${formatValueForDiagnostic(value)}.`
  }

  return undefined
}

const PROP_CONSTRAINT_OPERATORS_LIST =
  '{ eq }, { oneOf }, { required: true }, { present: true }, { absent: true }, { not }, { object }, { every }, or { some }'

const SCALAR_PROP_CONSTRAINT_OPERATORS_LIST =
  '{ eq }, { oneOf }, { required: true }, { present: true }, { absent: true }, or { not }'

function validatePropConstraint(
  value: unknown,
  fieldPath: string,
  allowStructured = true,
): string | undefined {
  const operatorsList = allowStructured
    ? PROP_CONSTRAINT_OPERATORS_LIST
    : SCALAR_PROP_CONSTRAINT_OPERATORS_LIST

  if (!isRecord(value)) {
    return `${fieldPath}: expected prop constraint object (${operatorsList}), got ${formatValueForDiagnostic(value)}.`
  }

  const keys = Object.keys(value)

  if (keys.length !== 1) {
    return `${fieldPath}: prop constraint must specify exactly one operator, got keys [${keys.map((k) => JSON.stringify(k)).join(', ')}].`
  }

  if ('eq' in value) {
    if (!isPrimitiveLiteral(value.eq)) {
      return `${fieldPath}.eq: expected string, number, or boolean, got ${formatValueForDiagnostic(value.eq)}.`
    }

    return undefined
  }

  if ('not' in value) {
    if (
      !isPrimitiveLiteral(value.not) &&
      !(Array.isArray(value.not) && value.not.length > 0 && value.not.every(isPrimitiveLiteral))
    ) {
      return `${fieldPath}.not: expected string, number, boolean, or non-empty array of them, got ${formatValueForDiagnostic(value.not)}.`
    }

    return undefined
  }

  if ('oneOf' in value) {
    if (
      !Array.isArray(value.oneOf) ||
      value.oneOf.length === 0 ||
      !value.oneOf.every(isPrimitiveLiteral)
    ) {
      return `${fieldPath}.oneOf: expected non-empty array of string, number, or boolean, got ${formatValueForDiagnostic(value.oneOf)}.`
    }

    return undefined
  }

  if ('required' in value) {
    if (value.required !== true) {
      return `${fieldPath}.required: expected true, got ${formatValueForDiagnostic(value.required)}.`
    }

    return undefined
  }

  if ('present' in value) {
    if (value.present !== true) {
      return `${fieldPath}.present: expected true, got ${formatValueForDiagnostic(value.present)}.`
    }

    return undefined
  }

  if ('absent' in value) {
    if (value.absent !== true) {
      return `${fieldPath}.absent: expected true, got ${formatValueForDiagnostic(value.absent)}.`
    }

    return undefined
  }

  if ('object' in value) {
    if (!allowStructured) {
      return `${fieldPath}: structured constraints ("object", "every", "some") are not supported in style selectors; expected one of ${SCALAR_PROP_CONSTRAINT_OPERATORS_LIST}.`
    }

    return validatePropsRecord(value.object, `${fieldPath}.object`, true, true)
  }

  if ('every' in value) {
    if (!allowStructured) {
      return `${fieldPath}: structured constraints ("object", "every", "some") are not supported in style selectors; expected one of ${SCALAR_PROP_CONSTRAINT_OPERATORS_LIST}.`
    }

    return validatePropConstraint(value.every, `${fieldPath}.every`, true)
  }

  if ('some' in value) {
    if (!allowStructured) {
      return `${fieldPath}: structured constraints ("object", "every", "some") are not supported in style selectors; expected one of ${SCALAR_PROP_CONSTRAINT_OPERATORS_LIST}.`
    }

    return validatePropConstraint(value.some, `${fieldPath}.some`, true)
  }

  return `${fieldPath}: expected one of ${operatorsList}.`
}

function validatePropsRecord(
  value: unknown,
  fieldPath: string,
  requireNonEmpty: boolean,
  allowStructured = true,
): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object of prop constraints, got ${formatValueForDiagnostic(value)}.`
  }

  const entries = Object.entries(value)

  if (requireNonEmpty && entries.length === 0) {
    return `${fieldPath}: expected at least one prop constraint.`
  }

  for (const [propName, constraint] of entries) {
    const err = validatePropConstraint(constraint, `${fieldPath}.${propName}`, allowStructured)

    if (err) {
      return err
    }
  }

  return undefined
}

function validateNodeSelector(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected a selector object, got ${formatValueForDiagnostic(value)}.`
  }

  if (
    value.component === undefined &&
    value.htmlTag === undefined &&
    value.props === undefined &&
    value.anyOf === undefined &&
    value.hasChildren === undefined &&
    value.hasTextChildren === undefined &&
    value.style === undefined
  ) {
    return `${fieldPath}: selector must specify at least one of "component", "htmlTag", "props", "anyOf", "hasChildren", "hasTextChildren", or "style".`
  }

  if (value.component !== undefined && value.htmlTag !== undefined) {
    return `${fieldPath}: selector cannot specify both "component" and "htmlTag".`
  }

  if (value.component !== undefined) {
    if (!isNonEmptyStringOrStringArray(value.component)) {
      return `${fieldPath}.component: expected non-empty string or string[], got ${formatValueForDiagnostic(value.component)}.`
    }

    const components = Array.isArray(value.component) ? value.component : [value.component]

    for (const comp of components) {
      if ((comp as string).trim() === '.*') {
        return `${fieldPath}.component: wildcard ".*" must have a non-empty component prefix (e.g. "Modal.*").`
      }
    }
  }

  if (value.htmlTag !== undefined && !isNonEmptyStringOrStringArray(value.htmlTag)) {
    return `${fieldPath}.htmlTag: expected non-empty string or string[], got ${formatValueForDiagnostic(value.htmlTag)}.`
  }

  if (value.props !== undefined) {
    const propsErr = validatePropsRecord(value.props, `${fieldPath}.props`, true, true)

    if (propsErr) {
      return propsErr
    }
  }

  if (value.style !== undefined) {
    const styleErr = validatePropsRecord(value.style, `${fieldPath}.style`, true, false)

    if (styleErr) {
      return styleErr
    }
  }

  if (value.hasChildren !== undefined && typeof value.hasChildren !== 'boolean') {
    return `${fieldPath}.hasChildren: expected boolean, got ${formatValueForDiagnostic(value.hasChildren)}.`
  }

  if (value.hasTextChildren !== undefined && typeof value.hasTextChildren !== 'boolean') {
    return `${fieldPath}.hasTextChildren: expected boolean, got ${formatValueForDiagnostic(value.hasTextChildren)}.`
  }

  if (value.anyOf !== undefined) {
    if (!Array.isArray(value.anyOf) || value.anyOf.length === 0) {
      return `${fieldPath}.anyOf: expected non-empty array of selectors, got ${formatValueForDiagnostic(value.anyOf)}.`
    }

    for (let i = 0; i < value.anyOf.length; i++) {
      const subErr = validateNodeSelector(value.anyOf[i], `${fieldPath}.anyOf[${i}]`)

      if (subErr) {
        return subErr
      }
    }
  }

  return undefined
}

function validateCountConditionRange(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  const matchErr = validateNodeSelector(value.match, `${fieldPath}.match`)

  if (matchErr) {
    return matchErr
  }

  if (value.min === undefined && value.max === undefined) {
    return `${fieldPath}: expected at least one of "min" or "max".`
  }

  if (value.min !== undefined && !isNonNegativeInteger(value.min)) {
    return `${fieldPath}.min: expected non-negative integer, got ${formatValueForDiagnostic(value.min)}.`
  }

  if (value.max !== undefined && !isNonNegativeInteger(value.max)) {
    return `${fieldPath}.max: expected non-negative integer, got ${formatValueForDiagnostic(value.max)}.`
  }

  if (value.min !== undefined && value.max !== undefined && value.min > value.max) {
    return `${fieldPath}: min (${value.min}) must be <= max (${value.max}).`
  }

  return undefined
}

function validateAncestorCondition(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected a selector or { match, stopAt? } object, got ${formatValueForDiagnostic(value)}.`
  }

  if ('match' in value) {
    const matchErr = validateNodeSelector(value.match, `${fieldPath}.match`)

    if (matchErr) {
      return matchErr
    }

    if (value.stopAt !== undefined) {
      const stopErr = validateNodeSelector(value.stopAt, `${fieldPath}.stopAt`)

      if (stopErr) {
        return stopErr
      }
    }

    return undefined
  }

  if ('stopAt' in value) {
    return `${fieldPath}: "stopAt" requires wrapping the selector in { match, stopAt }.`
  }

  return validateNodeSelector(value, fieldPath)
}

function validateRuleCondition(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  if (
    value.siblings === undefined &&
    value.descendants === undefined &&
    value.ancestor === undefined &&
    value.notAncestor === undefined
  ) {
    return `${fieldPath}: condition must specify at least one of "siblings", "descendants", "ancestor", or "notAncestor".`
  }

  if (value.siblings !== undefined) {
    const siblingsErr = validateCountConditionRange(value.siblings, `${fieldPath}.siblings`)

    if (siblingsErr) {
      return siblingsErr
    }
  }

  if (value.descendants !== undefined) {
    const descendantsErr = validateCountConditionRange(
      value.descendants,
      `${fieldPath}.descendants`,
    )

    if (descendantsErr) {
      return descendantsErr
    }

    if (isRecord(value.descendants) && value.descendants.stopAt !== undefined) {
      const stopErr = validateNodeSelector(
        value.descendants.stopAt,
        `${fieldPath}.descendants.stopAt`,
      )

      if (stopErr) {
        return stopErr
      }
    }

    if (
      isRecord(value.descendants) &&
      value.descendants.includeNestedScopes !== undefined &&
      typeof value.descendants.includeNestedScopes !== 'boolean'
    ) {
      return `${fieldPath}.descendants.includeNestedScopes: expected boolean, got ${formatValueForDiagnostic(value.descendants.includeNestedScopes)}.`
    }

    if (isRecord(value.descendants)) {
      const inPropErr = validateInProp(value.descendants.inProp, `${fieldPath}.descendants.inProp`)

      if (inPropErr) {
        return inPropErr
      }
    }
  }

  if (value.ancestor !== undefined) {
    const err = validateAncestorCondition(value.ancestor, `${fieldPath}.ancestor`)

    if (err) {
      return err
    }
  }

  if (value.notAncestor !== undefined) {
    const err = validateAncestorCondition(value.notAncestor, `${fieldPath}.notAncestor`)

    if (err) {
      return err
    }
  }

  return undefined
}

function validateChildMatchDepth(value: unknown, fieldPath: string): string | undefined {
  if (value !== undefined && value !== 'semantic' && value !== 'immediate') {
    return `${fieldPath}: expected "semantic" or "immediate", got ${formatValueForDiagnostic(value)}.`
  }

  return undefined
}

function validateAnatomyMatchDepth(value: unknown, fieldPath: string): string | undefined {
  if (
    value !== undefined &&
    value !== 'semantic' &&
    value !== 'immediate' &&
    value !== 'descendant'
  ) {
    return `${fieldPath}: expected "semantic", "immediate", or "descendant", got ${formatValueForDiagnostic(value)}.`
  }

  return undefined
}

function validateInProp(value: unknown, fieldPath: string): string | undefined {
  if (value !== undefined && !isNonEmptyStringOrStringArray(value)) {
    return `${fieldPath}: expected non-empty string or string[], got ${formatValueForDiagnostic(value)}.`
  }

  return undefined
}

function validateDescendantAssertionFields(
  assert: Record<string, unknown>,
  ctx: string,
  prefix: string,
): string | undefined {
  if (assert.stopAt !== undefined) {
    const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

    if (stopErr) {
      return stopErr
    }
  }

  if (assert.includeNestedScopes !== undefined && typeof assert.includeNestedScopes !== 'boolean') {
    return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
  }

  return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
}

function validateRuleAssertion(
  rule: Record<string, unknown>,
  patternId: string,
  ruleId: string,
  prefix: string,
): string | undefined {
  const assert = rule.assert as Record<string, unknown>
  const kind = assert.kind as PatternRuleAssertion['kind']
  const ctx = `pattern "${patternId}" rule "${ruleId}"`

  switch (kind) {
    case 'maxDescendants': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (!isNonNegativeInteger(assert.max)) {
        return `${ctx} (${prefix}.assert.max): expected non-negative integer, got ${formatValueForDiagnostic(assert.max)}.`
      }

      return validateDescendantAssertionFields(assert, ctx, prefix)
    }
    case 'minDescendants': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (!isNonNegativeInteger(assert.min)) {
        return `${ctx} (${prefix}.assert.min): expected non-negative integer, got ${formatValueForDiagnostic(assert.min)}.`
      }

      return validateDescendantAssertionFields(assert, ctx, prefix)
    }
    case 'requiresChild':
    case 'forbidsChild': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      const depthErr = validateChildMatchDepth(assert.depth, `${ctx} (${prefix}.assert.depth)`)

      if (depthErr) {
        return depthErr
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'requiresDescendant':
    case 'forbidsDescendant': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      return validateDescendantAssertionFields(assert, ctx, prefix)
    }
    case 'requiresAncestor':
    case 'forbidsAncestor': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'requiresParent':
    case 'forbidsParent': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      const depthErr = validateChildMatchDepth(assert.depth, `${ctx} (${prefix}.assert.depth)`)

      if (depthErr) {
        return depthErr
      }

      if (assert.stopAt !== undefined) {
        return validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)
      }

      return undefined
    }
    case 'requiresSibling':
    case 'forbidsSibling': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (assert.adjacent !== undefined && typeof assert.adjacent !== 'boolean') {
        return `${ctx} (${prefix}.assert.adjacent): expected boolean, got ${formatValueForDiagnostic(assert.adjacent)}.`
      }

      return undefined
    }
    case 'siblingOrder': {
      if (!Array.isArray(assert.order) || assert.order.length < 2) {
        return `${ctx} (${prefix}.assert.order): expected array of at least 2 selectors, got ${formatValueForDiagnostic(assert.order)}.`
      }

      for (let i = 0; i < assert.order.length; i++) {
        const err = validateNodeSelector(assert.order[i], `${ctx} (${prefix}.assert.order[${i}])`)

        if (err) {
          return err
        }
      }

      return undefined
    }
    case 'uniqueProp': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (typeof assert.prop !== 'string' || assert.prop.trim() === '') {
        return `${ctx} (${prefix}.assert.prop): expected non-empty string, got ${formatValueForDiagnostic(assert.prop)}.`
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      if (
        assert.includeNestedScopes !== undefined &&
        typeof assert.includeNestedScopes !== 'boolean'
      ) {
        return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'forbidsComponent': {
      if (assert.match === undefined && rule.when === undefined) {
        return `${ctx} (${prefix}.assert): "forbidsComponent" requires "match" or a "when" selector.`
      }

      if (assert.match !== undefined) {
        const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

        if (matchErr) {
          return matchErr
        }
      }

      if (assert.useInstead !== undefined && typeof assert.useInstead !== 'string') {
        return `${ctx} (${prefix}.assert.useInstead): expected string, got ${formatValueForDiagnostic(assert.useInstead)}.`
      }

      return undefined
    }
    case 'propConstraints': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "propConstraints" requires a "when" selector.`
      }

      return validatePropsRecord(assert.props, `${ctx} (${prefix}.assert.props)`, true)
    }
    case 'noRawHtml': {
      if (Array.isArray(assert.tags)) {
        if (
          assert.tags.length === 0 ||
          !assert.tags.every((t) => typeof t === 'string' && t.trim() !== '')
        ) {
          return `${ctx} (${prefix}.assert.tags): expected non-empty string[] or Record<string, string>, got ${formatValueForDiagnostic(assert.tags)}.`
        }
      } else if (isRecord(assert.tags)) {
        const entries = Object.entries(assert.tags)

        if (
          entries.length === 0 ||
          !entries.every(([k, v]) => k.trim() !== '' && typeof v === 'string' && v.trim() !== '')
        ) {
          return `${ctx} (${prefix}.assert.tags): expected non-empty Record<string, string> mapping HTML tag names to DS component names.`
        }
      } else {
        return `${ctx} (${prefix}.assert.tags): expected non-empty string[] or Record<string, string>, got ${formatValueForDiagnostic(assert.tags)}.`
      }

      if (assert.useInstead !== undefined && typeof assert.useInstead !== 'string') {
        return `${ctx} (${prefix}.assert.useInstead): expected string, got ${formatValueForDiagnostic(assert.useInstead)}.`
      }

      return undefined
    }
    case 'tokenOnlyStyles': {
      if (!Array.isArray(assert.properties) || assert.properties.length === 0) {
        return `${ctx} (${prefix}.assert.properties): expected non-empty array of ${INLINE_STYLE_PROPERTIES.map((p) => `"${p}"`).join(', ')}, got ${formatValueForDiagnostic(assert.properties)}.`
      }

      for (const prop of assert.properties) {
        if (
          typeof prop !== 'string' ||
          !(INLINE_STYLE_PROPERTIES as readonly string[]).includes(prop)
        ) {
          return `${ctx} (${prefix}.assert.properties): unknown style category ${formatValueForDiagnostic(prop)}. Expected one of ${INLINE_STYLE_PROPERTIES.map((p) => `"${p}"`).join(', ')}.`
        }
      }

      return undefined
    }
    case 'validTokens': {
      if (
        assert.prefixes !== undefined &&
        (!Array.isArray(assert.prefixes) ||
          !assert.prefixes.every((p) => typeof p === 'string' && p.trim() !== ''))
      ) {
        return `${ctx} (${prefix}.assert.prefixes): expected string[], got ${formatValueForDiagnostic(assert.prefixes)}.`
      }

      if (assert.checkDeprecated !== undefined && typeof assert.checkDeprecated !== 'boolean') {
        return `${ctx} (${prefix}.assert.checkDeprecated): expected boolean, got ${formatValueForDiagnostic(assert.checkDeprecated)}.`
      }

      return undefined
    }
  }
}

function validateCardinality(value: unknown, fieldPath: string): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (value === '1' || value === '0..1' || value === '1..*' || value === '0..*') {
    return undefined
  }

  if (isRecord(value)) {
    if (value.min === undefined && value.max === undefined) {
      return `${fieldPath}: expected at least one of "min" or "max".`
    }

    if (value.min !== undefined && !isNonNegativeInteger(value.min)) {
      return `${fieldPath}.min: expected non-negative integer, got ${formatValueForDiagnostic(value.min)}.`
    }

    if (value.max !== undefined && !isNonNegativeInteger(value.max)) {
      return `${fieldPath}.max: expected non-negative integer, got ${formatValueForDiagnostic(value.max)}.`
    }

    if (value.min !== undefined && value.max !== undefined && value.min > value.max) {
      return `${fieldPath}: min (${value.min}) must be <= max (${value.max}).`
    }

    return undefined
  }

  return `${fieldPath}: expected "1", "0..1", "1..*", "0..*", or { min?, max? }, got ${formatValueForDiagnostic(value)}.`
}

function validatePatternNode(value: unknown, fieldPath: string, isRoot = true): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  const selectorErr = validateNodeSelector(value, fieldPath)

  if (selectorErr) {
    return selectorErr
  }

  if (value.slot !== undefined && (typeof value.slot !== 'string' || value.slot.trim() === '')) {
    return `${fieldPath}.slot: expected non-empty string, got ${formatValueForDiagnostic(value.slot)}.`
  }

  if (value.description !== undefined && typeof value.description !== 'string') {
    return `${fieldPath}.description: expected string, got ${formatValueForDiagnostic(value.description)}.`
  }

  if (value.strictSlots !== undefined && typeof value.strictSlots !== 'boolean') {
    return `${fieldPath}.strictSlots: expected boolean, got ${formatValueForDiagnostic(value.strictSlots)}.`
  }

  if (value.allowConditional !== undefined && typeof value.allowConditional !== 'boolean') {
    return `${fieldPath}.allowConditional: expected boolean, got ${formatValueForDiagnostic(value.allowConditional)}.`
  }

  if (value.ownedByParent !== undefined) {
    if (isRoot) {
      return `${fieldPath}.ownedByParent: "ownedByParent" is only supported on child anatomy nodes.`
    }

    if (typeof value.ownedByParent !== 'boolean') {
      return `${fieldPath}.ownedByParent: expected boolean, got ${formatValueForDiagnostic(value.ownedByParent)}.`
    }
  }

  if (value.inProp !== undefined && isRoot) {
    return `${fieldPath}.inProp: "inProp" is only supported on child anatomy nodes.`
  }

  const inPropErr = validateInProp(value.inProp, `${fieldPath}.inProp`)

  if (inPropErr) {
    return inPropErr
  }

  if (value.depth !== undefined && isRoot) {
    return `${fieldPath}.depth: "depth" is only supported on child anatomy nodes.`
  }

  const depthErr = validateAnatomyMatchDepth(value.depth, `${fieldPath}.depth`)

  if (depthErr) {
    return depthErr
  }

  if (value.stopAt !== undefined) {
    const stopErr = validateNodeSelector(value.stopAt, `${fieldPath}.stopAt`)

    if (stopErr) {
      return stopErr
    }
  }

  if (value.includeNestedScopes !== undefined) {
    if (isRoot) {
      return `${fieldPath}.includeNestedScopes: "includeNestedScopes" is only supported on child anatomy nodes.`
    }

    if (typeof value.includeNestedScopes !== 'boolean') {
      return `${fieldPath}.includeNestedScopes: expected boolean, got ${formatValueForDiagnostic(value.includeNestedScopes)}.`
    }

    if (value.depth !== 'descendant') {
      return `${fieldPath}.includeNestedScopes: "includeNestedScopes" requires depth: "descendant".`
    }
  }

  if (value.message !== undefined && typeof value.message !== 'string') {
    return `${fieldPath}.message: expected string, got ${formatValueForDiagnostic(value.message)}.`
  }

  if (value.suggestion !== undefined && typeof value.suggestion !== 'string') {
    return `${fieldPath}.suggestion: expected string, got ${formatValueForDiagnostic(value.suggestion)}.`
  }

  if (value.ownedMessage !== undefined) {
    if (isRoot) {
      return `${fieldPath}.ownedMessage: "ownedMessage" is only supported on child anatomy nodes.`
    }

    if (typeof value.ownedMessage !== 'string') {
      return `${fieldPath}.ownedMessage: expected string, got ${formatValueForDiagnostic(value.ownedMessage)}.`
    }
  }

  if (value.ownedSuggestion !== undefined) {
    if (isRoot) {
      return `${fieldPath}.ownedSuggestion: "ownedSuggestion" is only supported on child anatomy nodes.`
    }

    if (typeof value.ownedSuggestion !== 'string') {
      return `${fieldPath}.ownedSuggestion: expected string, got ${formatValueForDiagnostic(value.ownedSuggestion)}.`
    }
  }

  if (value.condition !== undefined) {
    if (!isRoot) {
      return `${fieldPath}.condition: "condition" is only supported on the root anatomy node.`
    }

    const condErr = validateRuleCondition(value.condition, `${fieldPath}.condition`)

    if (condErr) {
      return condErr
    }
  }

  if (value.severity !== undefined) {
    if (!isRoot) {
      return `${fieldPath}.severity: "severity" is only supported on the root anatomy node.`
    }

    if (
      value.severity !== 'off' &&
      value.severity !== 'info' &&
      value.severity !== 'warning' &&
      value.severity !== 'error'
    ) {
      return `${fieldPath}.severity: expected "off", "info", "warning", or "error", got ${formatValueForDiagnostic(value.severity)}.`
    }
  }

  const cardinalityErr = validateCardinality(value.cardinality, `${fieldPath}.cardinality`)

  if (cardinalityErr) {
    return cardinalityErr
  }

  if (value.order !== undefined && value.order !== 'strict' && value.order !== 'any') {
    return `${fieldPath}.order: expected "strict" or "any", got ${formatValueForDiagnostic(value.order)}.`
  }

  if (value.children !== undefined) {
    if (!Array.isArray(value.children)) {
      return `${fieldPath}.children: expected an array, got ${formatValueForDiagnostic(value.children)}.`
    }

    for (let i = 0; i < value.children.length; i++) {
      const childErr = validatePatternNode(value.children[i], `${fieldPath}.children[${i}]`, false)

      if (childErr) {
        return childErr
      }
    }
  }

  return undefined
}

function hasOwnedByParentChild(node: unknown): boolean {
  if (!isRecord(node) || !Array.isArray(node.children)) {
    return false
  }

  for (const child of node.children) {
    if (isRecord(child) && (child.ownedByParent === true || hasOwnedByParentChild(child))) {
      return true
    }
  }

  return false
}

const PATTERN_CONFIG_STRING_ARRAY_FIELDS = [
  'ignorePatterns',
  'dsExcludedDirs',
  'dsExcludedFiles',
  'transparentComponents',
  'unwrapComponents',
  'boundaryComponents',
  'transparentHtmlTags',
  'interactiveHtmlTags',
  'nonVisualComponents',
] as const

const FORBIDDEN_OVERRIDE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const VALID_OVERRIDE_SEVERITIES = new Set(['off', 'info', 'warning', 'error'])

export function validatePatternConfig(
  value: unknown,
  fieldPath = 'patternConfig',
): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  for (const field of PATTERN_CONFIG_STRING_ARRAY_FIELDS) {
    const val = value[field]

    if (val === undefined) {
      continue
    }

    if (
      !Array.isArray(val) ||
      Array.from(val).some((item) => typeof item !== 'string' || item.trim() === '')
    ) {
      return `${fieldPath}.${field}: expected array of non-empty strings, got ${formatValueForDiagnostic(val)}.`
    }
  }

  for (const numField of ['maxInlineDepth', 'maxInlinedNodes'] as const) {
    const val = value[numField]

    if (val !== undefined && (typeof val !== 'number' || !Number.isInteger(val) || val < 1)) {
      return `${fieldPath}.${numField}: expected positive integer, got ${formatValueForDiagnostic(val)}.`
    }
  }

  if (value.overrides !== undefined) {
    if (!isRecord(value.overrides)) {
      return `${fieldPath}.overrides: expected an object mapping pattern or rule IDs to "off" | "info" | "warning" | "error", got ${formatValueForDiagnostic(value.overrides)}.`
    }

    for (const [key, val] of Object.entries(value.overrides)) {
      if (key.trim() === '' || FORBIDDEN_OVERRIDE_KEYS.has(key)) {
        return `${fieldPath}.overrides: invalid override key ${JSON.stringify(key)}.`
      }

      if (typeof val !== 'string' || !VALID_OVERRIDE_SEVERITIES.has(val)) {
        return `${fieldPath}.overrides[${JSON.stringify(key)}]: expected "off", "info", "warning", or "error", got ${formatValueForDiagnostic(val)}.`
      }
    }
  }

  return undefined
}

/**
 * Validates an unknown value as a `PatternSpec`, returning a human-readable
 * diagnostic naming the failing field and value, or `undefined` when valid.
 */
export function validatePatternSpec(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return `expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  if (value.schemaVersion !== '1') {
    return `schemaVersion: expected "1", got ${formatValueForDiagnostic(value.schemaVersion)}.`
  }

  if (typeof value.id !== 'string' || !isValidPatternId(value.id)) {
    return `id: expected kebab-case string, got ${formatValueForDiagnostic(value.id)}.`
  }

  if (typeof value.name !== 'string' || value.name.trim() === '') {
    return `name: expected non-empty string, got ${formatValueForDiagnostic(value.name)}.`
  }

  if (value.description !== undefined && typeof value.description !== 'string') {
    return `description: expected string, got ${formatValueForDiagnostic(value.description)}.`
  }

  if (
    value.category !== undefined &&
    (typeof value.category !== 'string' ||
      !(PATTERN_CATEGORIES as readonly string[]).includes(value.category))
  ) {
    return `category: expected one of ${PATTERN_CATEGORIES.map((c) => `"${c}"`).join(', ')}, got ${formatValueForDiagnostic(value.category)}.`
  }

  if (
    typeof value.status !== 'string' ||
    !(PATTERN_STATUSES as readonly string[]).includes(value.status)
  ) {
    return `status: expected one of ${PATTERN_STATUSES.map((s) => `"${s}"`).join(', ')}, got ${formatValueForDiagnostic(value.status)}.`
  }

  const whenToUseErr = validateOptionalStringArray(value.whenToUse, 'whenToUse')

  if (whenToUseErr) {
    return whenToUseErr
  }

  const whenNotToUseErr = validateOptionalStringArray(value.whenNotToUse, 'whenNotToUse')

  if (whenNotToUseErr) {
    return whenNotToUseErr
  }

  const tagsErr = validateOptionalStringArray(value.tags, 'tags')

  if (tagsErr) {
    return tagsErr
  }

  if (value.sourceFilePath !== undefined && typeof value.sourceFilePath !== 'string') {
    return `sourceFilePath: expected string, got ${formatValueForDiagnostic(value.sourceFilePath)}.`
  }

  if (
    !Array.isArray(value.relatedComponents) ||
    !value.relatedComponents.every((c) => typeof c === 'string')
  ) {
    return `relatedComponents: expected string[], got ${formatValueForDiagnostic(value.relatedComponents)}.`
  }

  if (value.anatomy !== undefined) {
    const anatomyErr = validatePatternNode(value.anatomy, 'anatomy')

    if (anatomyErr) {
      return anatomyErr
    }
  }

  if (!Array.isArray(value.rules)) {
    return `rules: expected an array, got ${formatValueForDiagnostic(value.rules)}.`
  }

  const hasAnatomy = value.anatomy !== undefined
  const hasOwnedChildren = hasAnatomy && hasOwnedByParentChild(value.anatomy)
  const seenRuleIds = new Set<string>()

  for (let i = 0; i < value.rules.length; i++) {
    const rule = value.rules[i]
    const prefix = `rules[${i}]`

    if (!isRecord(rule)) {
      return `${prefix}: expected an object, got ${formatValueForDiagnostic(rule)}.`
    }

    if (typeof rule.id !== 'string' || rule.id.trim() === '') {
      return `${prefix}.id: expected non-empty string, got ${formatValueForDiagnostic(rule.id)}.`
    }

    if (rule.id.includes('/')) {
      return `${prefix}.id: rule id ${formatValueForDiagnostic(rule.id)} must not contain "/" (reserved as patternId/ruleId separator).`
    }

    if (rule.id.includes(':')) {
      return `${prefix}.id: rule id ${formatValueForDiagnostic(rule.id)} must not contain ":" (reserved as baseline key delimiter).`
    }

    if (!isValidPatternId(rule.id)) {
      return `${prefix}.id: expected kebab-case string, got ${formatValueForDiagnostic(rule.id)}.`
    }

    if (seenRuleIds.has(rule.id)) {
      return `Duplicate rule id "${rule.id}" in pattern "${value.id}".`
    }

    seenRuleIds.add(rule.id)

    if (hasAnatomy && rule.id === 'anatomy') {
      return `${prefix}.id: rule id "anatomy" is reserved when the pattern defines an "anatomy".`
    }

    if (hasOwnedChildren && rule.id === 'anatomy-owned') {
      return `${prefix}.id: rule id "anatomy-owned" is reserved when the pattern anatomy defines "ownedByParent" children.`
    }

    if (rule.severity !== 'info' && rule.severity !== 'warning' && rule.severity !== 'error') {
      return `${prefix}.severity: expected "info", "warning", or "error", got ${formatValueForDiagnostic(rule.severity)}.`
    }

    if (!isRecord(rule.assert) || typeof rule.assert.kind !== 'string') {
      return `pattern "${value.id}" rule "${rule.id}" (${prefix}.assert.kind): expected string, got ${formatValueForDiagnostic(isRecord(rule.assert) ? rule.assert.kind : rule.assert)}.`
    }

    if (!(PATTERN_ASSERTION_KINDS as readonly string[]).includes(rule.assert.kind)) {
      return `pattern "${value.id}" rule "${rule.id}" (${prefix}.assert.kind): unknown assertion kind ${formatValueForDiagnostic(rule.assert.kind)}. Expected one of ${PATTERN_ASSERTION_KINDS.map((k) => `"${k}"`).join(', ')}.${suggestAssertionKind(rule.assert.kind)}`
    }

    if (typeof rule.message !== 'string') {
      return `${prefix}.message: expected string, got ${formatValueForDiagnostic(rule.message)}.`
    }

    if (rule.suggestion !== undefined && typeof rule.suggestion !== 'string') {
      return `${prefix}.suggestion: expected string, got ${formatValueForDiagnostic(rule.suggestion)}.`
    }

    if (rule.when !== undefined) {
      const whenErr = validateNodeSelector(
        rule.when,
        `pattern "${value.id}" rule "${rule.id}" (${prefix}.when)`,
      )

      if (whenErr) {
        return whenErr
      }
    }

    if (rule.condition !== undefined) {
      const conditionErr = validateRuleCondition(
        rule.condition,
        `pattern "${value.id}" rule "${rule.id}" (${prefix}.condition)`,
      )

      if (conditionErr) {
        return conditionErr
      }
    }

    const assertionErr = validateRuleAssertion(rule, value.id, rule.id, prefix)

    if (assertionErr) {
      return assertionErr
    }

    if (
      rule.include !== undefined &&
      (!Array.isArray(rule.include) ||
        rule.include.length === 0 ||
        !rule.include.every((p) => typeof p === 'string' && p.trim() !== ''))
    ) {
      return `${prefix}.include: expected non-empty string[], got ${formatValueForDiagnostic(rule.include)}.`
    }

    if (
      rule.exclude !== undefined &&
      (!Array.isArray(rule.exclude) ||
        rule.exclude.length === 0 ||
        !rule.exclude.every((p) => typeof p === 'string' && p.trim() !== ''))
    ) {
      return `${prefix}.exclude: expected non-empty string[], got ${formatValueForDiagnostic(rule.exclude)}.`
    }
  }

  return undefined
}

export function isValidPatternSpec(value: unknown): value is PatternSpec {
  return validatePatternSpec(value) === undefined
}

/**
 * Validates, deduplicates, derives `relatedComponents`, and sorts patterns
 * from a normalized `patterns` config. Pure, synchronous, and browser-safe.
 */
export function resolvePatterns(config: NormalizedPatternsConfig): ResolvedPatterns {
  const configErr = validatePatternConfig(config, 'patterns')

  if (configErr !== undefined) {
    throw new Error(`Invalid patterns config: ${configErr}`)
  }

  const patterns: PatternSpec[] = []
  const byId = new Set<string>()

  for (let i = 0; i < config.patterns.length; i++) {
    const raw = config.patterns[i]
    const err = validatePatternSpec(raw)

    if (err !== undefined) {
      throw new Error(`Invalid PatternSpec at patterns[${i}]: ${err}`)
    }

    const valid = raw

    if (byId.has(valid.id)) {
      throw new Error(`Duplicate pattern id "${valid.id}".`)
    }

    byId.add(valid.id)
    patterns.push({
      ...valid,
      relatedComponents: deriveRelatedComponents({
        anatomy: valid.anatomy,
        rules: valid.rules,
        relatedComponents: valid.relatedComponents,
      }),
    })
  }

  const hasOverrides = config.overrides && Object.keys(config.overrides).length > 0
  const hasIgnorePatterns = Boolean(config.ignorePatterns && config.ignorePatterns.length > 0)
  const hasTransparentComponents = Boolean(
    config.transparentComponents && config.transparentComponents.length > 0,
  )
  const hasUnwrapComponents = Boolean(config.unwrapComponents && config.unwrapComponents.length > 0)
  const hasBoundaryComponents = Boolean(
    config.boundaryComponents && config.boundaryComponents.length > 0,
  )
  const hasNonVisualComponents = Boolean(
    config.nonVisualComponents && config.nonVisualComponents.length > 0,
  )
  const patternConfig: PatternConfig | undefined =
    hasIgnorePatterns ||
    hasTransparentComponents ||
    hasUnwrapComponents ||
    hasBoundaryComponents ||
    config.transparentHtmlTags ||
    config.interactiveHtmlTags ||
    hasNonVisualComponents ||
    hasOverrides ||
    config.maxInlineDepth !== undefined ||
    config.maxInlinedNodes !== undefined
      ? {
          ...(hasIgnorePatterns ? { ignorePatterns: [...config.ignorePatterns!] } : {}),
          ...(hasTransparentComponents
            ? { transparentComponents: [...config.transparentComponents!] }
            : {}),
          ...(hasUnwrapComponents ? { unwrapComponents: [...config.unwrapComponents!] } : {}),
          ...(hasBoundaryComponents ? { boundaryComponents: [...config.boundaryComponents!] } : {}),
          ...(config.transparentHtmlTags
            ? { transparentHtmlTags: [...config.transparentHtmlTags] }
            : {}),
          ...(config.interactiveHtmlTags
            ? { interactiveHtmlTags: [...config.interactiveHtmlTags] }
            : {}),
          ...(hasNonVisualComponents
            ? { nonVisualComponents: [...config.nonVisualComponents!] }
            : {}),
          ...(hasOverrides ? { overrides: { ...config.overrides } } : {}),
          ...(config.maxInlineDepth !== undefined ? { maxInlineDepth: config.maxInlineDepth } : {}),
          ...(config.maxInlinedNodes !== undefined
            ? { maxInlinedNodes: config.maxInlinedNodes }
            : {}),
        }
      : undefined

  return {
    patterns: sortPatterns(patterns),
    ...(patternConfig ? { patternConfig } : {}),
  }
}
