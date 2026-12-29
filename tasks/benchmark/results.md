# Recontent Benchmark Reference Results

Reference numbers captured on one machine for orientation and scaling-curve visibility. Always compare `before` and `after` on the same machine under similar load (`--save before` → `--compare before`).

- **Date:** 2026-12-26
- **Commit:** `0733668`
- **Node:** `v25.1.0`
- **Hardware:** Apple M3 Pro (11 cores), macOS arm64
- **Macro runs:** `3` (median / min reported)

## Micro In-Process Benchmarks

| Benchmark                       |  Median |     Min |     p95 |  Ops/sec |
| ------------------------------- | ------: | ------: | ------: | -------: |
| color/generate-scale            | 0.067ms | 0.065ms | 0.084ms |  15.0k/s |
| tokens/diagnose-registry-1k     |  1.03ms |  1.02ms |  1.15ms |    969/s |
| tokens/resolve-all-themes-1k    |  3.76ms |  3.66ms |  3.92ms |    266/s |
| tokens/reverse-alias-index-1k   | 0.118ms | 0.116ms | 0.148ms |   8.5k/s |
| tokens/contrast-rules-50x6      | 0.274ms | 0.270ms | 0.303ms |   3.7k/s |
| extract/single-tsx-large        |  2.89ms |  2.81ms |  6.43ms |    346/s |
| extract/graph-200-files         |  17.7ms |  16.7ms |  22.2ms |     56/s |
| extract/css-and-tailwind-200    |  3.00ms |  2.92ms |  6.37ms |    334/s |
| extract/scan-imports-200        |  4.39ms |  4.31ms |  4.74ms |    228/s |
| evaluate/200-files-all-rules    |  7.49ms |  7.18ms |  9.32ms |    134/s |
| evaluate/1000-files-all-rules   |  34.1ms |  32.5ms |  35.5ms |     29/s |
| evaluate/apply-inline-ignores   | 0.025ms | 0.025ms | 0.026ms |  39.3k/s |
| plugins/css-1k                  |  3.06ms |  3.02ms |  3.34ms |    327/s |
| plugins/tailwind-1k             |  3.72ms |  3.65ms |  4.10ms |    269/s |
| plugins/dtcg-1k                 |  1.72ms |  1.69ms |  1.84ms |    580/s |
| plugins/typescript-1k           |  4.99ms |  4.84ms |  5.55ms |    201/s |
| plugins/docs-1k-100c            |  13.8ms |  13.2ms |  15.5ms |     72/s |
| plugins/design-md-1k-100c       |  5.52ms |  5.06ms |  7.06ms |    181/s |
| plugins/inspect-1k-100c         |  4.00ms |  3.70ms |  5.80ms |    250/s |
| plugins/all-combined-1k-100c    |  44.3ms |  42.7ms |  45.4ms |     23/s |
| inspect/create-snapshot-1k-100c |  3.20ms |  3.09ms |  5.68ms |    313/s |
| inspect/search-snapshot         | 0.513ms | 0.501ms | 0.570ms |   1.9k/s |
| inspect/select-tokens           | 0.583ms | 0.570ms | 0.608ms |   1.7k/s |
| inspect/select-components       | 0.004ms | 0.004ms | 0.005ms | 227.7k/s |

## Macro CLI: `recontent check`

### Wall Time & Peak RSS

| Benchmark                               |  Median |     Min | Peak RSS | Notes                         |
| --------------------------------------- | ------: | ------: | -------: | ----------------------------- |
| check/synthetic-200/full-cold           | 410.0ms | 402.3ms |   176 MB | 199 files, 20e/15w            |
| check/synthetic-200/full-warm           | 442.9ms | 440.8ms |   178 MB | 199 files, 20e/15w            |
| check/synthetic-200/affected-cold       | 444.2ms | 438.6ms |   175 MB | 165 affected / 199 files      |
| check/synthetic-200/affected-warm       | 475.3ms | 448.9ms |   176 MB | 165 affected (0.86× vs full)  |
| check/synthetic-1000/full-cold          | 537.7ms | 530.4ms |   220 MB | 999 files, 95e/73w            |
| check/synthetic-1000/full-warm          | 594.2ms | 589.2ms |   221 MB | 999 files, 95e/73w            |
| check/synthetic-1000/affected-cold      | 599.6ms | 587.7ms |   221 MB | 845 affected / 999 files      |
| check/synthetic-1000/affected-warm      | 586.3ms | 581.6ms |   220 MB | 845 affected (0.92× vs full)  |
| check/synthetic-3000/full-cold          | 876.4ms | 840.1ms |   321 MB | 2999 files, 283e/218w         |
| check/synthetic-3000/full-warm          | 971.4ms | 956.2ms |   321 MB | 2999 files, 283e/218w         |
| check/synthetic-3000/affected-cold      |   1.02s |   1.00s |   337 MB | 2545 affected / 2999 files    |
| check/synthetic-3000/affected-warm      | 938.0ms | 927.8ms |   323 MB | 2545 affected (0.93× vs full) |
| check/tailwind-playground/cold          |   1.01s |   1.00s |   365 MB | 71 files, 0e/0w               |
| check/tailwind-playground/warm          | 564.3ms | 556.1ms |   178 MB | 71 files, 0e/0w               |
| check/tailwind-playground/affected-warm | 464.9ms | 441.1ms |   176 MB | 1 affected / 71 files         |

### Phase Breakdown (`--stats --format json`)

| Benchmark                               | config | introspect | collect |  cache | extract | evaluate |
| --------------------------------------- | -----: | ---------: | ------: | -----: | ------: | -------: |
| check/synthetic-200/full-cold           | 13.0ms |          — |  3.00ms |      — |  54.0ms |   24.0ms |
| check/synthetic-200/full-warm           | 14.0ms |          — |  2.00ms | 20.0ms |  54.0ms |   26.0ms |
| check/synthetic-200/affected-cold       | 5.00ms |          — |  3.00ms |      — |  62.0ms |   18.0ms |
| check/synthetic-200/affected-warm       | 6.00ms |          — |  2.00ms | 20.0ms |  55.0ms |   19.0ms |
| check/synthetic-1000/full-cold          | 13.0ms |          — |  8.00ms |      — | 182.0ms |   36.0ms |
| check/synthetic-1000/full-warm          | 13.0ms |          — |  7.00ms | 25.0ms | 179.0ms |   37.0ms |
| check/synthetic-1000/affected-cold      | 4.00ms |          — |  7.00ms |      — | 217.0ms |   33.0ms |
| check/synthetic-1000/affected-warm      | 6.00ms |          — |  7.00ms | 24.0ms | 176.0ms |   30.0ms |
| check/synthetic-3000/full-cold          | 22.0ms |          — |  14.0ms |      — | 457.0ms |   74.0ms |
| check/synthetic-3000/full-warm          | 13.0ms |          — |  13.0ms | 34.0ms | 457.0ms |   74.0ms |
| check/synthetic-3000/affected-cold      | 6.00ms |          — |  14.0ms |      — | 614.0ms |   70.0ms |
| check/synthetic-3000/affected-warm      | 5.00ms |          — |  13.0ms | 35.0ms | 432.0ms |   81.0ms |
| check/tailwind-playground/cold          | 65.0ms |    649.0ms |  16.0ms |      — |  39.0ms |   10.0ms |
| check/tailwind-playground/warm          | 77.0ms |     16.0ms |  16.0ms | 2.00ms |  36.0ms |   15.0ms |
| check/tailwind-playground/affected-warm | 94.0ms |     20.0ms |  22.0ms | 1.00ms |  21.0ms |   8.00ms |

## Macro CLI: `recontent build` & `inspect`

| Benchmark                                          |  Median |     Min | Peak RSS | Notes                            |
| -------------------------------------------------- | ------: | ------: | -------: | -------------------------------- |
| build/small/build-cold                             | 801.2ms | 796.6ms |   355 MB | 250t / 30c                       |
| build/small/build-warm                             | 414.2ms | 413.5ms |   179 MB | warm cache                       |
| build/small/build-check                            | 419.2ms | 418.8ms |   179 MB | CI freshness check               |
| build/small/inspect-warm                           | 350.7ms | 342.2ms |   156 MB | 363 tokens, 32 components        |
| build/small/inspect-snapshot                       | 309.0ms | 306.3ms |   141 MB | snapshot (363t / 32c)            |
| build/small/inspect-search                         | 304.1ms | 303.5ms |   144 MB | 29 hits                          |
| build/medium/build-cold                            | 942.5ms | 938.6ms |   382 MB | 1000t / 100c                     |
| build/medium/build-warm                            | 519.8ms | 517.9ms |   227 MB | warm cache                       |
| build/medium/build-check                           | 522.9ms | 516.2ms |   221 MB | CI freshness check               |
| build/medium/inspect-warm                          | 387.2ms | 371.6ms |   167 MB | 1227 tokens, 102 components      |
| build/medium/inspect-snapshot                      | 312.2ms | 301.8ms |   143 MB | snapshot (1227t / 102c)          |
| build/medium/inspect-search                        | 315.4ms | 314.7ms |   158 MB | 99 hits                          |
| build/large/build-cold                             |   1.19s |   1.19s |   428 MB | 2500t / 250c                     |
| build/large/build-warm                             | 724.5ms | 721.6ms |   331 MB | warm cache                       |
| build/large/build-check                            | 822.8ms | 750.4ms |   333 MB | CI freshness check               |
| build/large/inspect-warm                           | 492.1ms | 437.4ms |   182 MB | 2943 tokens, 252 components      |
| build/large/inspect-snapshot                       | 331.1ms | 317.6ms |   150 MB | snapshot (2943t / 252c)          |
| build/large/inspect-search                         | 340.0ms | 329.3ms |   176 MB | 249 hits                         |
| build/tailwind-playground/build-check-cold         |   1.16s |   1.11s |   373 MB | cold --check                     |
| build/tailwind-playground/build-check-warm         | 455.5ms | 450.3ms |   178 MB | warm --check                     |
| build/tailwind-playground/inspect-warm             | 361.1ms | 358.9ms |   156 MB | 146 tokens, 54 components        |
| build/tailwind-playground/inspect-snapshot         | 298.2ms | 297.5ms |   142 MB | docs/recontent.json (146t / 54c) |
| build/tailwind-playground/inspect-component-button | 304.5ms | 303.6ms |   142 MB | Button detail                    |
