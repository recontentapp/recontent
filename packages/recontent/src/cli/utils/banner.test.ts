import { describe, expect, test } from '@jest/globals'

import { shouldRenderCliHeader } from './banner.js'

describe('shouldRenderCliHeader', () => {
  test.each([
    { label: 'TTY without suppression env', isTTY: true, env: {}, expected: true },
    { label: 'non-TTY stream', isTTY: false, env: {}, expected: false },
    { label: 'TTY with NO_COLOR=1', isTTY: true, env: { NO_COLOR: '1' }, expected: false },
    { label: 'TTY with empty NO_COLOR', isTTY: true, env: { NO_COLOR: '' }, expected: true },
    { label: 'TTY with CI=true', isTTY: true, env: { CI: 'true' }, expected: false },
    { label: 'TTY with CI=1', isTTY: true, env: { CI: '1' }, expected: false },
    { label: 'TTY with CI=false', isTTY: true, env: { CI: 'false' }, expected: true },
    { label: 'TTY with CI=0', isTTY: true, env: { CI: '0' }, expected: true },
  ])('$label -> $expected', ({ isTTY, env, expected }) => {
    expect(shouldRenderCliHeader({ isTTY }, env)).toBe(expected)
  })
})
