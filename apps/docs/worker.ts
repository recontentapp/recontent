import * as Negotiation from 'vocs/server/negotiation'

type AssetsBinding = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

type Env = {
  ASSETS: AssetsBinding
}

function markdownResponse(body: BodyInit | null, status: number, canonicalHref?: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'text/markdown; charset=utf-8',
    Vary: Negotiation.vary,
  }

  if (canonicalHref) {
    headers['Link'] = `<${canonicalHref}>; rel="canonical"`
  }

  return new Response(body, { status, headers })
}

async function serveHtml(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request)
  const headers = new Headers(response.headers)
  headers.append('Vary', Negotiation.vary)

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return env.ASSETS.fetch(request)
    }

    const url = new URL(request.url)
    const { pathname } = url

    if (pathname.startsWith('/assets/md/')) {
      return env.ASSETS.fetch(request)
    }

    const explicit = pathname.endsWith('.md')

    if (!explicit && pathname.split('/').at(-1)?.includes('.')) {
      return env.ASSETS.fetch(request)
    }

    if (explicit) {
      const direct = await env.ASSETS.fetch(request)

      if (direct.ok) {
        return direct
      }
    }

    const wantsMarkdown = Negotiation.prefers({
      accept: request.headers.get('accept') ?? undefined,
      pathname,
      userAgent: request.headers.get('user-agent') ?? undefined,
    })

    if (!wantsMarkdown) {
      return serveHtml(request, env)
    }

    if (!explicit && pathname === '/') {
      const llms = await env.ASSETS.fetch(new Request(new URL('/llms.txt', url.origin), request))

      if (llms.ok) {
        return markdownResponse(llms.body, 200)
      }

      return serveHtml(request, env)
    }

    const target = Negotiation.page(pathname)
    const assetPath = `/assets/md${Negotiation.path(target)}`
    const md = await env.ASSETS.fetch(new Request(new URL(assetPath, url.origin), request))

    if (md.ok) {
      return markdownResponse(md.body, 200, `${url.origin}${target}`)
    }

    if (explicit) {
      return markdownResponse('Not found\n', 404)
    }

    return serveHtml(request, env)
  },
}
