import { type CommentLike } from '../evaluate/ignore-directives.js'

export type OxcParseOptions = {
  lang?: 'js' | 'jsx' | 'ts' | 'tsx' | 'dts'
  sourceType?: 'script' | 'module' | 'commonjs' | 'unambiguous'
}

export type OxcEcmaScriptModule = {
  staticImports: readonly {
    moduleRequest: { value: string }
    entries: readonly {
      isType: boolean
      localName: { value: string }
      importName: { kind: string; name: string | null }
    }[]
  }[]
  staticExports: readonly {
    start: number
    end: number
    entries: readonly {
      isType: boolean
      moduleRequest: { value: string } | null
      importName: { kind: string; name: string | null }
      exportName: { kind: string; name: string | null }
      localName: { kind: string; name: string | null }
    }[]
  }[]
  dynamicImports?: readonly {
    moduleRequest: { start: number; end: number }
  }[]
}

export type OxcParseResult = {
  readonly program: unknown
  readonly module: OxcEcmaScriptModule
  readonly comments: readonly CommentLike[]
  readonly errors: readonly { readonly message: string }[]
}

export type OxcParseSync = (
  filename: string,
  sourceText: string,
  options?: OxcParseOptions,
) => OxcParseResult
