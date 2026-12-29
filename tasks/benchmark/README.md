# Recontent Benchmarks

Self-contained, zero-dependency performance benchmark suites for Recontent.

## Suites

1. **`micro`** (`pnpm bench:micro`): In-process benchmarks exercising `@recontentapp/core` and `recontent/plugins` hot paths directly in memory (token/color math, `oxc-parser` extraction, rule evaluation, plugin emission, snapshot/inspect selectors) without CLI startup or disk I/O noise.
2. **`check`** (`pnpm bench:check`): End-to-end CLI benchmarks running `packages/recontent/dist/cli/bin.mjs check` against seeded synthetic consumer codebases (200 / 1,000 / 3,000 files) plus `apps/tailwind-playground`, measuring wall time, peak RSS, cold vs warm cache, `--affected` speedups, and internal `--stats` phase timings (`config`, `introspect`, `collect`, `cache`, `extract`, `evaluate`).
3. **`build`** (`pnpm bench:build`): End-to-end CLI benchmarks running `recontent build` (cold, warm, `--check`) and `recontent inspect` (warm cache vs published snapshot, plus `inspect search`) across 3 synthetic design system scales (`small`: 250 tokens / 30 components, `medium`: 1,000 / 100, `large`: 2,500 / 250) plus `apps/tailwind-playground`.

## Before / After Refactor Workflow

Always run `pnpm build` before benchmarking — both macro and micro suites measure the built `dist/` artifacts.

```sh
pnpm build
pnpm bench:micro --save before

# ... implement your refactor or performance bet ...

pnpm build
pnpm bench:micro --compare before
```

The same `--save <name>` and `--compare <name>` flags work on `pnpm bench`, `pnpm bench:check`, and `pnpm bench:build`. Saved baselines are stored in the git-ignored `tasks/benchmark/.cache/baselines/` directory.

You can also compare any two saved baselines directly:

```sh
pnpm bench:compare micro-before micro-after
```

## Useful Flags

- `--runs <n>` — number of measured runs for macro suites (default: `3`)
- `--filter <substr>` — run only benchmarks whose ID contains `<substr>`
- `--sizes 200,1000,3000` — override synthetic file counts for `bench:check`
- `--presets small,medium,large` — override synthetic DS presets for `bench:build`
- `--skip-playground` — skip `apps/tailwind-playground` in macro suites
- `--threshold <pct>` — delta threshold for `[faster]` / `[slower]` classification in `--compare` (default: `5`)
- `--fail-on-regression` — exit `1` if `--compare` detects a slowdown beyond `--threshold` or a sanity-count change
- `--json` — print structured JSON output

## Reading the Numbers

- **Wall time**: `median` is the primary comparison metric; `min` shows best-case floor; micro benchmarks also report `p95` and `ops/sec`.
- **Peak RSS**: measured via `/usr/bin/time -l` (macOS) or `/usr/bin/time -v` (Linux).
- **Sanity checks**: every benchmark verifies output counts (findings, files collected, emitted files, tokens/components). If a refactor changes counts, `--compare` flags `[sanity changed!]` so broken short-circuits cannot masquerade as speedups.
- **Caveat**: one machine, one day. Always compare `before` and `after` on the same machine under similar load, and treat the shape and scaling curve of the numbers as the signal. Reference numbers live in [results.md](./results.md).
