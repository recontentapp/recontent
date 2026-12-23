import { styleText } from 'node:util'

const DESIGN_SYSTEM_QUIPS = [
  "Component docs that don't expire by next sprint.",
  'Rename a token without a company-wide scavenger hunt.',
  "Friends don't let friends hardcode #3b82f6.",
  'Because gray-450-final-v2 is not a design system.',
  'Ending the 47-shades-of-gray era, one token at a time.',
  "Dark mode shouldn't require a dark ritual.",
  'Design tokens in, pixel debates out.',
] as const

export function renderCliHeader(
  version: string,
  stream: NodeJS.WriteStream = process.stdout,
): string {
  function style(format: Parameters<typeof styleText>[0], text: string): string {
    return styleText(format, text, { stream })
  }

  const quip = DESIGN_SYSTEM_QUIPS[Math.floor(Math.random() * DESIGN_SYSTEM_QUIPS.length)]

  return [
    '',
    `  ${style('redBright', '▄  ▄')}`,
    ` ${style('redBright', '▀▀▀▀▀▀')}  ${style('bold', 'recontent')} ${style('dim', `v${version}`)}`,
    ` ${style('yellow', '▀▀▀▀▀▀')}  Design system toolchain for humans & agents`,
    ` ${style('blueBright', '▀▀▀▀▀▀')}  ${style(['dim', 'italic'], `"${quip}"`)}`,
    '',
  ].join('\n')
}
