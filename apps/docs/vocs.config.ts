import { defineConfig } from 'vocs/config'

import { sidebar } from './sidebar.ts'

const baseUrl = process.env.DOCS_BASE_URL ?? 'https://recontent.app'

export default defineConfig({
  title: 'Recontent.app',
  titleTemplate: `%s · Recontent.app`,
  description:
    'Define typed tokens, introspect React components, and serve both from one CLI to your team, coding agents, and CI.',
  baseUrl,
  renderStrategy: 'full-static',
  colorScheme: 'light dark',
  accentColor: 'var(--system-color-accent-coral)',
  logoUrl: { light: '/logo-light.svg', dark: '/logo-dark.svg' },
  iconUrl: '/favicon.png',
  ogImageUrl: `${baseUrl}/og.png`,
  head: {
    meta: {
      ogImageWidth: 1200,
      ogImageHeight: 630,
      ogImageType: 'image/png',
      ogImageAlt: 'Recontent — The design system toolchain for humans & agents.',
    },
  },
  editLink: {
    link: 'https://github.com/recontentapp/recontent/edit/master/apps/docs/src/pages/:path',
    text: 'Suggest changes',
  },
  socials: [{ icon: 'github', link: 'https://github.com/recontentapp/recontent' }],
  topNav: [
    {
      text: 'Playground',
      link: '/playground',
    },
    {
      text: 'Changelog',
      link: 'https://github.com/recontentapp/recontent/releases',
      external: true,
    },
    {
      text: 'GitHub',
      link: 'https://github.com/recontentapp/recontent',
      external: true,
    },
  ],
  sidebar,
  twoslash: {},
})
