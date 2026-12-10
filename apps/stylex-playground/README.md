# StyleX playground

A minimal app that exercises Recontent's [StyleX](https://stylexjs.com) output: a token file,
scale helpers and a dark theme, consumed by `stylex.create`.

## Scripts

Run from this directory, after `pnpm install` and `pnpm build` at the repository root (the app
uses the workspace build of `recontent`).

| Script            | What it does                                             |
| ----------------- | -------------------------------------------------------- |
| `pnpm start`      | Generates tokens, then serves the app.                   |
| `pnpm dev:tokens` | Runs `recontent build`, writing `src/generated/stylex/`. |
| `pnpm build`      | Generates tokens and builds the app.                     |
| `pnpm typecheck`  | Type-checks the app and the config.                      |

## Files

```text
recontent.config.ts     Reference and system tokens, a `dark` theme, the `stylex()` plugin
src/generated/stylex/   Generated `tokens.stylex.ts`, scale helpers and themes
src/App.tsx             Reads `vars`, scales and `darkTheme` from the generated files
```

Edit `recontent.config.ts`, then run `pnpm dev:tokens` to regenerate the StyleX files.
