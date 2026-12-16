import ts from 'typescript'

import { PLAYGROUND_TYPE_FILES } from '../../generated/playground-types.ts'
import type { PlaygroundDiagnostic, TsCompletionItem, TsHoverInfo } from './types.ts'

const CONFIG_FILE = '/recontent.config.ts'
const LIB_FILE = '/lib.es.d.ts'

const MINIMAL_ES_LIB = `
interface Object { toString(): string; valueOf(): Object; hasOwnProperty(v: PropertyKey): boolean; }
interface ObjectConstructor { keys(o: object): string[]; values<T>(o: Record<string, T>): T[]; entries<T>(o: Record<string, T>): [string, T][]; assign<T, U>(t: T, s: U): T & U; fromEntries<T = any>(entries: Iterable<readonly [PropertyKey, T]>): { [k: string]: T }; }
declare var Object: ObjectConstructor;
interface Function { apply(this: Function, thisArg: any, argArray?: any): any; call(this: Function, thisArg: any, ...argArray: any[]): any; bind(this: Function, thisArg: any, ...argArray: any[]): any; readonly length: number; readonly name: string; }
interface CallableFunction extends Function {}
interface NewableFunction extends Function {}
interface IArguments { [index: number]: any; length: number; }
interface String { readonly length: number; charAt(pos: number): string; slice(start?: number, end?: number): string; split(sep: string | RegExp): string[]; trim(): string; toLowerCase(): string; toUpperCase(): string; replace(s: string | RegExp, r: string): string; replaceAll(s: string | RegExp, r: string): string; includes(s: string): boolean; startsWith(s: string): boolean; endsWith(s: string): boolean; }
interface StringConstructor { (value?: any): string; }
declare var String: StringConstructor;
interface Number { toFixed(fractionDigits?: number): string; toString(radix?: number): string; }
interface NumberConstructor { (value?: any): number; isFinite(n: unknown): boolean; isNaN(n: unknown): boolean; }
declare var Number: NumberConstructor;
interface Boolean {}
interface BooleanConstructor { (value?: any): boolean; }
declare var Boolean: BooleanConstructor;
interface RegExp { test(s: string): boolean; exec(s: string): RegExpExecArray | null; }
interface RegExpExecArray extends Array<string> { index: number; input: string; }
interface Symbol { readonly description: string | undefined; }
interface SymbolConstructor { readonly iterator: unique symbol; }
declare var Symbol: SymbolConstructor;
interface IteratorResult<T, TReturn = any> { done?: boolean; value: T; }
interface Iterator<T, TReturn = any, TNext = any> { next(...args: [] | [TNext]): IteratorResult<T, TReturn>; }
interface Iterable<T> { [Symbol.iterator](): Iterator<T>; }
interface IterableIterator<T> extends Iterator<T> { [Symbol.iterator](): IterableIterator<T>; }
interface Generator<T = unknown, TReturn = any, TNext = unknown> extends Iterator<T, TReturn, TNext> { [Symbol.iterator](): Generator<T, TReturn, TNext>; }
interface ReadonlyArray<T> { readonly length: number; readonly [n: number]: T; [Symbol.iterator](): IterableIterator<T>; map<U>(fn: (v: T, i: number) => U): U[]; filter(fn: (v: T, i: number) => unknown): T[]; find(fn: (v: T, i: number) => unknown): T | undefined; some(fn: (v: T, i: number) => unknown): boolean; every(fn: (v: T, i: number) => unknown): boolean; includes(v: T): boolean; join(sep?: string): string; slice(start?: number, end?: number): T[]; flatMap<U>(fn: (v: T, i: number) => U | readonly U[]): U[]; }
interface Array<T> extends ReadonlyArray<T> { length: number; [n: number]: T; push(...items: T[]): number; pop(): T | undefined; shift(): T | undefined; sort(compareFn?: (a: T, b: T) => number): this; }
interface ArrayConstructor { isArray(arg: any): arg is any[]; from<T>(iterable: Iterable<T> | ArrayLike<T>): T[]; }
declare var Array: ArrayConstructor;
interface ArrayLike<T> { readonly length: number; readonly [n: number]: T; }
interface Promise<T> { then<TResult1 = T, TResult2 = never>(onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): Promise<TResult1 | TResult2>; catch<TResult = never>(onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<T | TResult>; }
interface PromiseLike<T> { then<TResult1 = T, TResult2 = never>(onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2>; }
interface ReadonlyMap<K, V> { readonly size: number; get(key: K): V | undefined; has(key: K): boolean; keys(): IterableIterator<K>; values(): IterableIterator<V>; entries(): IterableIterator<[K, V]>; [Symbol.iterator](): IterableIterator<[K, V]>; }
interface Map<K, V> extends ReadonlyMap<K, V> { set(key: K, value: V): this; delete(key: K): boolean; clear(): void; }
interface ReadonlySet<T> { readonly size: number; has(value: T): boolean; values(): IterableIterator<T>; [Symbol.iterator](): IterableIterator<T>; }
interface Set<T> extends ReadonlySet<T> { add(value: T): this; delete(value: T): boolean; clear(): void; }
interface Error { name: string; message: string; stack?: string; }
interface Math { abs(x: number): number; floor(x: number): number; ceil(x: number): number; round(x: number): number; min(...values: number[]): number; max(...values: number[]): number; }
declare var Math: Math;
type PropertyKey = string | number | symbol;
type Partial<T> = { [P in keyof T]?: T[P]; };
type Required<T> = { [P in keyof T]-?: T[P]; };
type Readonly<T> = { readonly [P in keyof T]: T[P]; };
type Pick<T, K extends keyof T> = { [P in K]: T[P]; };
type Record<K extends keyof any, T> = { [P in K]: T; };
type Exclude<T, U> = T extends U ? never : T;
type Extract<T, U> = T extends U ? T : never;
type Omit<T, K extends keyof any> = Pick<T, Exclude<keyof T, K>>;
type NonNullable<T> = T & {};
type Parameters<T extends (...args: any) => any> = T extends (...args: infer P) => any ? P : never;
type ReturnType<T extends (...args: any) => any> = T extends (...args: any) => infer R ? R : any;
type TemplateStringsArray = ReadonlyArray<string> & { readonly raw: ReadonlyArray<string>; };
`

export type PlaygroundTsService = {
  getDiagnostics(code: string): PlaygroundDiagnostic[]
  getCompletions(code: string, offset: number): TsCompletionItem[]
  getHover(code: string, offset: number): TsHoverInfo | null
}

/** Creates a lazy, virtual-FS TypeScript LanguageService seeded with Recontent's real `.d.mts` files. */
export function createPlaygroundTsService(): PlaygroundTsService {
  const files = new Map<string, string>([
    [LIB_FILE, MINIMAL_ES_LIB],
    ...Object.entries(PLAYGROUND_TYPE_FILES),
    [CONFIG_FILE, ''],
  ])
  let version = 0

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    noLib: true,
    skipLibCheck: true,
    allowJs: false,
  }

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [LIB_FILE, CONFIG_FILE],
    getScriptVersion: (fileName) => (fileName === CONFIG_FILE ? String(version) : '1'),
    getScriptSnapshot: (fileName) => {
      const content = files.get(fileName)

      return content !== undefined ? ts.ScriptSnapshot.fromString(content) : undefined
    },
    getCurrentDirectory: () => '/',
    getCompilationSettings: () => compilerOptions,
    getDefaultLibFileName: () => LIB_FILE,
    fileExists: (fileName) => files.has(fileName),
    readFile: (fileName) => files.get(fileName),
    directoryExists: (dirName) => {
      const normalized = dirName.endsWith('/') ? dirName : `${dirName}/`

      for (const key of files.keys()) {
        if (key.startsWith(normalized)) {
          return true
        }
      }

      return false
    },
    getDirectories: () => [],
  }

  const service = ts.createLanguageService(host, ts.createDocumentRegistry())

  function updateCode(code: string) {
    if (files.get(CONFIG_FILE) !== code) {
      files.set(CONFIG_FILE, code)
      version += 1
    }
  }

  return {
    getDiagnostics(code: string): PlaygroundDiagnostic[] {
      updateCode(code)
      const all = [
        ...service.getSyntacticDiagnostics(CONFIG_FILE),
        ...service.getSemanticDiagnostics(CONFIG_FILE),
      ]
      const results: PlaygroundDiagnostic[] = []

      for (const diag of all) {
        if (
          diag.category !== ts.DiagnosticCategory.Error &&
          diag.category !== ts.DiagnosticCategory.Warning
        ) {
          continue
        }

        const start = diag.start ?? 0
        const length = diag.length ?? 1
        const sf = diag.file

        if (sf) {
          const startPos = sf.getLineAndCharacterOfPosition(start)
          const endPos = sf.getLineAndCharacterOfPosition(start + length)
          results.push({
            severity: diag.category === ts.DiagnosticCategory.Warning ? 'warning' : 'error',
            source: 'ts',
            message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
            line: startPos.line + 1,
            col: startPos.character + 1,
            endCol: endPos.line === startPos.line ? endPos.character + 1 : startPos.character + 2,
          })
        } else {
          results.push({
            severity: diag.category === ts.DiagnosticCategory.Warning ? 'warning' : 'error',
            source: 'ts',
            message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
          })
        }
      }

      return results
    },

    getCompletions(code: string, offset: number): TsCompletionItem[] {
      updateCode(code)
      const info = service.getCompletionsAtPosition(CONFIG_FILE, offset, {
        includeCompletionsForModuleExports: false,
      })

      if (!info) {
        return []
      }

      return info.entries.slice(0, 60).map((entry) => ({
        label: entry.name,
        kind: entry.kind,
        detail: entry.kindModifiers || undefined,
      }))
    },

    getHover(code: string, offset: number): TsHoverInfo | null {
      updateCode(code)
      const quick = service.getQuickInfoAtPosition(CONFIG_FILE, offset)

      if (!quick) {
        return null
      }

      const display = ts.displayPartsToString(quick.displayParts)
      const docs = ts.displayPartsToString(quick.documentation)
      const text = docs ? `${display}\n\n${docs}` : display

      if (!text.trim()) {
        return null
      }

      return {
        text,
        from: quick.textSpan.start,
        to: quick.textSpan.start + quick.textSpan.length,
      }
    },
  }
}
