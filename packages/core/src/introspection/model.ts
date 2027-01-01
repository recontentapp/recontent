export type ImportPathConfig = string | { root: string; prefix?: string }

export type IntrospectionEntry = {
  /** Barrel file, relative to the config. Every export that resolves to a React component is introspected. */
  entry: string
  /**
   * How consumers import the components from this entry, to print an import statement for each.
   * - A module specifier (a package, or an alias of `entry`): `import { Button } from "<specifier>"`.
   * - `{ root, prefix }` when there is no barrel for consumers and each component's own file is imported:
   *   the specifier is `prefix` plus the path of the file defining the component relative to `root`
   *   (relative to the config), without extension or trailing `/index`. A default export is imported as a default import.
   */
  importPath: ImportPathConfig
  /** Export names to skip for this entry. */
  exclude?: readonly string[]
}

export type IntrospectionConfigInput = (
  | {
      /** Barrel file, relative to the config. Every export that resolves to a React component is introspected. */
      entry: string
      /** How consumers import the components, to print an import statement for each. */
      importPath: ImportPathConfig
    }
  | {
      /**
       * Multiple entrypoints for subpath-exported packages or multi-barrel repos.
       * Pass either an array of `{ entry, importPath, exclude? }` objects or a map
       * of `{ [importPath]: entryFile }` (e.g. `{ "@acme/ds/button": "src/button/index.ts" }`).
       */
      entries: readonly IntrospectionEntry[] | Readonly<Record<string, string>>
    }
) & {
  /** Defaults to the nearest tsconfig.json upward from the first entry. */
  tsconfig?: string
  /** Export names to skip across all entries. */
  exclude?: readonly string[]
}

export type NormalizedIntrospectionConfig = {
  entries: IntrospectionEntry[]
  tsconfig?: string
  exclude?: string[]
}

export type PatternPropRequirements = {
  /** Exact component name -> sorted unique prop names constrained on it across patterns. */
  exact: Record<string, string[]>
  /** Wildcard prefix (e.g. `"Button"` for `"Button.*"`) -> sorted unique prop names constrained on it. */
  prefixes: Record<string, string[]>
}

export type ExampleInfo = {
  /** From `<caption>…</caption>` in the `@example` tag. */
  title?: string
  /** Without surrounding code fences, dedented. */
  code: string
}

export type ExternalLink = {
  /** From `<caption>…</caption>` in the `@link` tag. */
  title?: string
  /** Absolute `http(s)` URL. */
  url: string
}

/** What a JSDoc comment says, shared by components, props and types. */
export type Documentation = {
  description?: string
  deprecated?: true | string
  /** `@experimental`, with its text if any: the API may change without notice. */
  experimental?: true | string
  /** The first resolved `{@link}` in the `@deprecated` text: a component name or type id. */
  replacement?: string
  /** One per `@example` tag. */
  examples?: ExampleInfo[]
  /** `@usage` (markdown): when to use it, when not to. Components and types only. */
  usage?: string
  /** One per `@link <caption>Figma</caption> https://…` tag: design files, guidelines, anything outside the code. */
  externalLinks?: ExternalLink[]
  /** Component names and type ids that `{@link}`s in the documentation resolve to, sorted. Unresolved links stay plain text. */
  links?: string[]
}

export type PropInfo = Documentation & {
  name: string
  /** Declared type text when there is a type node, else the checker's rendering. */
  type: string
  /** `type` with a project-local alias expanded, e.g. `Width` → `number | "auto"`. Only set when it differs. */
  resolved?: string
  /** Set when the non-nullable type is a union of literals. */
  values?: (string | number | boolean)[]
  /** Ids of the project types `type` mentions, sorted. Each is in the introspection's `types`. */
  references?: string[]
  /** Id of the project interface or type alias that declares the prop, when there is one. It is in the introspection's `types`. */
  declaredIn?: string
  required: boolean
  /** `@default` tag, else the destructuring default in the implementation, as written in source (`"\"solid\""`), not evaluated: unlike `values`, which holds JSON values. */
  defaultValue?: string
}

export type InheritedProps = {
  /** The most derived type the props come from, e.g. `ButtonHTMLAttributes`. */
  name: string
  package?: string
  /** Sorted prop names. */
  props: string[]
  /** Prop names explicitly omitted from a deferred library type (e.g. `Omit<ComponentPropsWithoutRef<T>, 'className' | 'style'>`). */
  omitted?: string[]
}

export type TypeParameterInfo = {
  name: string
  constraint?: string
  default?: string
}

export type ComponentInfo = Documentation & {
  /** Export name, dotted for subcomponents (`Tabs.Item`). */
  name: string
  typeParameters?: TypeParameterInfo[]
  /** Posix path relative to the config root. For cross-file wrappers, points to the underlying project implementation file. */
  sourceFilePath: string
  /** The statement that imports it, e.g. `import { Button } from "@acme/ds"`. Absent when `introspection.importPath` is a `{ root }` and the component is outside it. */
  import?: string
  /** `@category`: groups components in the docs and in `recontent inspect components`. */
  category?: string
  /** One per `@stories` tag: posix paths, relative to the config root, of Storybook stories files. */
  stories?: string[]
  /** True when the component has `@usage` or at least one `@example`; description, props and types do not count. */
  documented: boolean
  /** Props declared outside node_modules, sorted by name. */
  props: PropInfo[]
  inherits: InheritedProps[]
  /** Ids of the project types its props mention directly, sorted. A type's own references lead to the rest. */
  references: string[]
}

/** A named type declared in the project that components' props depend on, transitively. External types stay as written. */
export type TypeInfo = Documentation & {
  /** The declared name; `name (src/path.ts)` only when two project types share a name. Unique. */
  id: string
  name: string
  kind: 'interface' | 'type' | 'enum'
  typeParameters?: TypeParameterInfo[]
  /** Posix path relative to the config root. */
  sourceFilePath: string
  /** The type-only import statement when exported by an introspection entry, e.g. `import type { BadgeTone } from "@acme/ui"`. */
  import?: string
  /** The declaration as written, comments removed, without `export`. */
  definition: string
  /** Interfaces and object-literal aliases: members sorted by name, described like component props. */
  members?: PropInfo[]
  inherits?: InheritedProps[]
  /** Enums and literal-union aliases. */
  values?: (string | number | boolean)[]
  /** Ids of the project types this one mentions directly, sorted. */
  references: string[]
}

/** True when the component has `@usage` or at least one `@example`; description, props and types do not count. */
export function isComponentDocumented(doc: Pick<Documentation, 'usage' | 'examples'>): boolean {
  return (
    (typeof doc.usage === 'string' && /\S/.test(doc.usage)) ||
    (Array.isArray(doc.examples) &&
      doc.examples.some((example) => typeof example?.code === 'string' && /\S/.test(example.code)))
  )
}

/**
 * Returns true when `component` is a dotted subcomponent whose parent component
 * (e.g. `Card` for `Card.Header`) or namespace root (`Modal.Root` for `Modal.Body`)
 * is present in `documentedNames`.
 */
export function hasDocumentedParent(
  componentName: string,
  documentedNames: ReadonlySet<string>,
): boolean {
  if (!componentName.includes('.')) {
    return false
  }

  const segments = componentName.split('.')

  for (let len = segments.length - 1; len >= 1; len--) {
    const prefix = segments.slice(0, len).join('.')

    if (documentedNames.has(prefix) || documentedNames.has(`${prefix}.Root`)) {
      return true
    }
  }

  return false
}

/**
 * Marks dotted subcomponents as `documented` when their parent component or
 * namespace `.Root` is documented (e.g. `Card.Header` via `Card`, `Modal.Body` via `Modal.Root`).
 */
export function inheritSubcomponentDocumentation(components: ComponentInfo[]): void {
  const documentedNames = new Set<string>()

  for (const comp of components) {
    if (comp.documented) {
      documentedNames.add(comp.name)
    }
  }

  if (documentedNames.size === 0) {
    return
  }

  for (const comp of components) {
    if (!comp.documented && hasDocumentedParent(comp.name, documentedNames)) {
      comp.documented = true
    }
  }
}

/**
 * Ids of project types `type` references outside deprecated-only members.
 * References from heritage clauses, type parameter constraints, and other
 * non-member positions are preserved.
 */
export function activeTypeReferences(type: TypeInfo): string[] {
  if (!type.members?.length) {
    return type.references
  }

  const activeRefs = new Set<string>()
  const deprecatedRefs = new Set<string>()

  for (const member of type.members) {
    const target = member.deprecated ? deprecatedRefs : activeRefs

    for (const ref of member.references ?? []) {
      target.add(ref)
    }

    if (!member.deprecated && member.declaredIn) {
      activeRefs.add(member.declaredIn)
    }
  }

  if (deprecatedRefs.size === 0) {
    return type.references
  }

  return type.references.filter((ref) => !deprecatedRefs.has(ref) || activeRefs.has(ref))
}

/** The types with these ids and everything they reference, transitively, each once, the given ones first. */
export function typeClosure(ids: string[], types: TypeInfo[]): TypeInfo[] {
  const byId = new Map(types.map((type) => [type.id, type]))
  const closure: TypeInfo[] = []
  const seen = new Set<string>()
  const queue = [...ids]

  for (let index = 0; index < queue.length; index++) {
    const type = byId.get(queue[index])

    if (!type || seen.has(type.id)) {
      continue
    }

    seen.add(type.id)
    closure.push(type)
    queue.push(...type.references)
  }

  return closure
}
