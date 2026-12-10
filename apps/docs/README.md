# Recontent docs

The documentation site at [recontent.app](https://recontent.app), built with
[Vocs](https://vocs.dev) and deployed to Cloudflare with Wrangler.

The site themes itself with Recontent: `recontent.config.ts` defines its colors, and the `css()`
plugin writes them to `src/generated/`, keyed on Vocs' `data-vocs-theme` attribute.

## Scripts

Run from this directory, after `pnpm install` and `pnpm build` at the repository root.

| Script             | What it does                                                     |
| ------------------ | ---------------------------------------------------------------- |
| `pnpm dev`         | Generates the theme, then serves the site with hot reload.       |
| `pnpm build`       | Generates the theme and builds the site to `dist/`.              |
| `pnpm preview`     | Serves the built site.                                           |
| `pnpm test`        | Builds every config snippet and checks pages against `STYLE.md`. |
| `pnpm style:check` | Checks pages against `STYLE.md` only.                            |
| `pnpm typecheck`   | Type-checks the site and the snippets.                           |
| `pnpm deploy`      | Deploys `dist/public` with Wrangler.                             |

## Writing pages

- Pages live in `src/pages/` as MDX. Add new pages to `sidebar.ts`.
- Follow [`STYLE.md`](./STYLE.md): short sentences, imperative mood, one term per meaning.
- Put config examples in `src/snippets/*.config.ts` and include them with
  `// [!include ~/snippets/<name>.config.ts]`, so `pnpm test` builds them.
