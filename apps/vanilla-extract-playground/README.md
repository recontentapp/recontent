# vanilla-extract playground

A small app that exercises Recontent's [vanilla-extract](https://vanilla-extract.style) output,
along with themes on three axes, component docs and guides.

## Scripts

Run from this directory, after `pnpm install` and `pnpm build` at the repository root (the app
uses the workspace build of `recontent`).

| Script                 | What it does                                                        |
| ---------------------- | ------------------------------------------------------------------- |
| `pnpm start`           | Generates tokens, then serves the app.                              |
| `pnpm dev:tokens`      | Runs `recontent build`: tokens, `design.html` and `DESIGN.md`.      |
| `pnpm storybook`       | Serves Storybook on http://localhost:6006.                          |
| `pnpm build:storybook` | Builds Storybook to `storybook-static/`, embedded by `design.html`. |
| `pnpm build`           | Generates tokens and builds the app.                                |
| `pnpm typecheck`       | Type-checks the app and the config.                                 |
| `pnpm recontent ...`   | Runs any Recontent command, such as `pnpm recontent inspect`.       |

## What it covers

- **Tokens**: reference palettes, system tokens (colors, spacing, shadow, border, typography,
  transition and gradient scales) and component tokens for `Sticker`.
- **Themes**: three axes, `mode` (`dark`), `brand` (`cobalt`, `emerald`) and `density`
  (`compact`), switchable from the Storybook toolbar.
- **Plugins**: `vanillaExtract()` writes `src/generated/tokens.css.ts`; `contrast()`, `docs()`
  and `designMD()` validate and document the system.
- **Components**: `Sticker`, introspected from `src/components.ts`, with usage notes, examples
  and stories.
- **Guides**: Markdown files in `guides/`.

Build Storybook before `pnpm dev:tokens` so `docs/design.html` embeds the stories.
