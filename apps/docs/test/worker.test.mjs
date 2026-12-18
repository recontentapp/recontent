import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import worker from '../worker.ts'

const STATIC_ASSETS = new Map([
  ['/', { body: '<html>home</html>', contentType: 'text/html; charset=utf-8' }],
  ['/cli/build', { body: '<html>cli build</html>', contentType: 'text/html; charset=utf-8' }],
  [
    '/llms.txt',
    { body: '# Recontent\n- /cli/build.md\n', contentType: 'text/plain; charset=utf-8' },
  ],
  [
    '/assets/md/index.md',
    { body: '# Home Markdown\n', contentType: 'text/markdown; charset=utf-8' },
  ],
  [
    '/assets/md/cli/build.md',
    { body: '# CLI Build\n', contentType: 'text/markdown; charset=utf-8' },
  ],
  [
    '/custom.md',
    { body: '# Static Public Markdown\n', contentType: 'text/markdown; charset=utf-8' },
  ],
])

const env = {
  ASSETS: {
    async fetch(input) {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      )
      const asset = STATIC_ASSETS.get(url.pathname)

      if (!asset) {
        return new Response('<html>404</html>', {
          status: 404,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      }

      return new Response(asset.body, {
        status: 200,
        headers: { 'Content-Type': asset.contentType },
      })
    },
  },
}

function request(pathname, headers = {}) {
  return worker.fetch(new Request(`https://recontent.app${pathname}`, { headers }), env)
}

void describe('docs Cloudflare Worker markdown negotiation', () => {
  void test('serves HTML with Vary header to browsers', async () => {
    const res = await request('/cli/build', {
      accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'user-agent': 'Mozilla/5.0',
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.match(res.headers.get('vary') ?? '', /Accept, User-Agent/)
    assert.equal(await res.text(), '<html>cli build</html>')
  })

  void test('rewrites .md suffix to /assets/md/<page>.md with canonical Link', async () => {
    const res = await request('/cli/build.md', {
      accept: 'text/html',
      'user-agent': 'Mozilla/5.0',
    })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(res.headers.get('link'), '<https://recontent.app/cli/build>; rel="canonical"')
    assert.equal(await res.text(), '# CLI Build\n')
  })

  void test('serves markdown for Accept: text/markdown header', async () => {
    const res = await request('/cli/build', { accept: 'text/markdown' })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(await res.text(), '# CLI Build\n')
  })

  void test('serves llms.txt for root with Accept: text/markdown and home markdown for /index.md', async () => {
    const rootRes = await request('/', { accept: 'text/markdown' })
    assert.equal(rootRes.status, 200)
    assert.equal(rootRes.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(await rootRes.text(), '# Recontent\n- /cli/build.md\n')

    const indexMdRes = await request('/index.md')
    assert.equal(indexMdRes.status, 200)
    assert.equal(indexMdRes.headers.get('link'), '<https://recontent.app/>; rel="canonical"')
    assert.equal(await indexMdRes.text(), '# Home Markdown\n')
  })

  void test('serves markdown to terminal and AI agents without .md suffix', async () => {
    const res = await request('/cli/build', { 'user-agent': 'curl/8.7.1' })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(await res.text(), '# CLI Build\n')
  })

  void test('serves static public .md files directly as-is', async () => {
    const res = await request('/custom.md')
    assert.equal(res.status, 200)
    assert.equal(await res.text(), '# Static Public Markdown\n')
  })

  void test('returns 404 markdown for unknown .md paths', async () => {
    const res = await request('/does-not-exist.md')
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
    assert.equal(await res.text(), 'Not found\n')
  })
})
