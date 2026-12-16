# Murakumo fleet probe · 2026-12-16

A read-only look at what serves `qwen4-35b-a3b` today and how fast one request
runs while the fleet carries its own traffic. Used by the engine-comparison
ontology ([docs/engine-comparison.md](../../../docs/engine-comparison.md)).
This is a `fleet-live` observation, not a same-host benchmark: it cannot be
ranked against other engines' numbers.

## Requests

```sh
node osdk/engine-comparison/probe.mts --out bench/results/2026-12-16-murakumo-fleet-probe/raw --runs 3
node osdk/engine-comparison/cli.mts record bench/results/2026-12-16-murakumo-fleet-probe
```

- Endpoint: the Orca loopback gateway `http://127.0.0.1:18236/v1/chat/completions`
  (service `murakumo-qwen4-mcp-http` 2.1.0), which tunnels to the dan-lan
  router `127.0.0.1:18230`.
- Three sequential streamed requests, `temperature 0`, `reasoning_effort none`,
  `max_tokens 192`, one fixed 46-token prompt with no personal data.
- The probe reads `/health` first and refuses to send if fewer than 2 of the
  pool's slots are free or anything is queued. Each run saw 5 of 8 slots busy.
- Decode rate = (completion tokens − 1) / (last content chunk − first content chunk).

| Run | Served by | TTFT ms | Completion tokens | Decode tok/s |
| ---: | --- | ---: | ---: | ---: |
| 1 | zebulun | 816 | 155 | 52.9 |
| 2 | zebulun | 205 | 163 | 67.9 |
| 3 | judah | 778 | 158 | 59.0 |

Median decode 59.0 tok/s, median TTFT 778 ms. The three outputs differ
(`outputSha256` in each file) although temperature is 0; Splash documents that
its default `--verify-rows auto` makes greedy outputs vary from run to run.

Raw data: `raw/`, listed with sha256 in `raw.sha256sums`; the sha256 of that
listing is `2a81204617d686bd30c2f6615203e6963b52e0458bda5208b401cd35e4e81d44`.

## What runs where (read the same morning)

Read over `ssh dan-lan` with `ps`, `lsof` and `shasum`; command lines were
filtered for tokens and none are recorded here.

- `127.0.0.1:18230` on dan-lan is held by `node .../MurakumoInference/router/dan-fleet-supervisor.mts`,
  which imports `./router-service.mts`. That supervisor is not in this repository.
- The sha256 of the deployed `router.mts` (`544f5c02…`), `router-service.mts` (`a69d058b…`),
  `kekkai-gate.mts` (`3a3dcd43…`) and `node-7735hs.mts` (`df06c9e4…`) equal
  `tools/fleet-router/` at `eed7d9ac`.
- `router-service.mjs`, `mac-mini-router.mjs` and their `.bak` copies are still in the
  directory; no process runs them.
- dan-lan runs Splash from `/opt/homebrew/Cellar/splash/1.7.8` (`splash serve-native`).
  Other nodes were not read.
- `GET http://127.0.0.1:18237/health` (the tunnel to the router) answers `401 unauthorized`
  without the bearer.
- `GET https://api.murakumo.cloud/ready?model=qwen4-35b-a3b` answered
  `service local-murakumo`, `source node-owned-fleet`, 8 configured / 6 busy / 2 free,
  `qwen4-35b-a3b` 8 ready, `qwen3-8b-q4_k_m` 1 ready.
