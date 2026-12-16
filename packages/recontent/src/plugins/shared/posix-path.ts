/** Lightweight pure-JS POSIX path helpers for browser-safe plugin execution. */

function toSlashes(p: string): string {
  return p.replaceAll('\\', '/')
}

export function posixIsAbsolute(p: string): boolean {
  const s = toSlashes(p)

  return s.startsWith('/') || /^[a-zA-Z]:\//.test(s)
}

export function posixNormalize(p: string): string {
  const s = toSlashes(p)

  if (s === '') {
    return '.'
  }

  const isAbs = s.startsWith('/')
  const driveMatch = !isAbs ? /^([a-zA-Z]:)(\/.*)$/.exec(s) : null
  const prefix = isAbs ? '/' : driveMatch ? `${driveMatch[1]}/` : ''
  const rest = isAbs ? s.slice(1) : driveMatch ? driveMatch[2].slice(1) : s
  const trailingSlash = s.length > 1 && s.endsWith('/')

  const parts: string[] = []

  for (const part of rest.split('/')) {
    if (part === '' || part === '.') {
      continue
    }

    if (part === '..') {
      if (parts.length > 0 && parts.at(-1) !== '..') {
        parts.pop()
      } else if (!prefix) {
        parts.push('..')
      }
    } else {
      parts.push(part)
    }
  }

  let out = prefix + parts.join('/')

  if (out === '') {
    return trailingSlash ? './' : '.'
  }

  if (trailingSlash && !out.endsWith('/')) {
    out += '/'
  }

  return out
}

export function posixJoin(...segments: string[]): string {
  const nonEmpty = segments.map(toSlashes).filter((s) => s.length > 0)

  if (nonEmpty.length === 0) {
    return '.'
  }

  return posixNormalize(nonEmpty.join('/'))
}

export function posixResolve(...segments: string[]): string {
  let resolved = ''

  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = toSlashes(segments[i])

    if (seg === '') {
      continue
    }

    resolved = resolved === '' ? seg : `${seg}/${resolved}`

    if (posixIsAbsolute(seg)) {
      break
    }
  }

  const normalized = posixNormalize(resolved)

  return normalized.length > 1 && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

export function posixRelative(from: string, to: string): string {
  const fromNorm = posixResolve(from)
  const toNorm = posixResolve(to)

  if (fromNorm === toNorm) {
    return ''
  }

  const fromParts = fromNorm.split('/').filter((p) => p !== '' && p !== '.')
  const toParts = toNorm.split('/').filter((p) => p !== '' && p !== '.')

  let common = 0

  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common++
  }

  const up = Array.from({ length: fromParts.length - common }, () => '..')
  const down = toParts.slice(common)

  return [...up, ...down].join('/')
}
