# StyleX playground

A React + [StyleX](https://stylexjs.com) design system playground exercising Recontent's full
toolchain: StyleX tokens and multi-axis themes (`getTheme`), WCAG contrast validation,
TypeScript component introspection, typed composition patterns, guides, `design.html`,
`DESIGN.md`, and `recontent.json`.

## Scripts

Run from this directory, after `pnpm install` and `pnpm build` at the repository root (the app
uses the workspace build of `recontent`).

| Script               | What it does                                                                |
| -------------------- | --------------------------------------------------------------------------- |
| `pnpm start`         | Generates tokens & docs, then serves the app.                               |
| `pnpm dev:tokens`    | Runs `recontent build`, writing `src/generated/stylex/` and `docs/`.        |
| `pnpm build`         | Generates tokens & docs, then builds the app.                               |
| `pnpm typecheck`     | Type-checks components, patterns, app, and config.                          |
| `pnpm check`         | Checks UI conformance against `patterns/` and design tokens.                |
| `pnpm inspect [...]` | Browses tokens, components, types, patterns, and guides as agents see them. |

## Files

```text
recontent.config.ts     Tokens, multi-axis themes, introspection, patterns, guides & plugins
patterns/               Typed composition patterns (`Modal.*`, `Card`, `Toolbar`, guardrails)
guides/                 Markdown guides for StyleX theming & usage
src/components/         StyleX UI components (polymorphic, generic, discriminated unions, namespace)
src/demos/              Cross-file helper components exercising pattern inlining
src/generated/stylex/   Generated `tokens.stylex.ts`, scale helpers, and multi-axis `themes.ts`
docs/                   Generated `design.html`, `DESIGN.md`, and `recontent.json`
src/App.tsx             Interactive playground switching mode, brand, and density axes
```
