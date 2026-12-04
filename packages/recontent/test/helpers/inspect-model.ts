import {
  ComponentInfo,
  isComponentDocumented,
  PropInfo,
  TypeInfo,
  DocToken,
} from '@recontentapp/core'

/** Builders for the inspect model, shared by the select and render specs. */

export function token(
  path: string,
  type: DocToken['type'],
  extra: Partial<DocToken> = {},
): DocToken {
  return {
    layer: path.split('.')[0] as DocToken['layer'],
    path,
    name: path.split('.').at(-1)!,
    type,
    cssVar: `--${path.replaceAll('.', '-')}`,
    values: { default: 'x' },
    ...extra,
  }
}

export function prop(name: string, extra: Partial<PropInfo> = {}): PropInfo {
  return {
    name,
    type: 'string',
    required: false,
    ...extra,
  }
}

export function component(name: string, extra: Partial<ComponentInfo> = {}): ComponentInfo {
  return {
    name,
    sourceFilePath: 'src/x.tsx',
    line: 1,
    documented: isComponentDocumented(extra),
    props: [],
    inherits: [],
    references: [],
    ...extra,
  }
}

export function typeInfo(
  id: string,
  references: string[] = [],
  extra: Partial<TypeInfo> = {},
): TypeInfo {
  return {
    id,
    name: id.replace(/ \(.*/, ''),
    kind: 'interface',
    sourceFilePath: 'src/x.ts',
    line: 1,
    definition: `interface ${id} {}`,
    references,
    ...extra,
  }
}
