# 2026-12-16 · E4: the engine binary serves /v1

Plan step E4 / migration step `s-serve-v1`. The Amu-built engine binary `kusanagi-serve` answers an
OpenAI-compatible `/v1` on `127.0.0.1:18434`. This record checks its answers against the engine's own greedy oracle
and against llama.cpp on the same GGUF, and records first-token latency. What the server supports is in
[docs/engine-serve.md](../../../docs/engine-serve.md).

## Setup

- MacBook Pro, Apple M1 Max, 32 GB, macOS 26. The host was shared with other work. Load averages are recorded
  per round in `raw/results.json`: about 26–52 during the engine rounds and 30–42 during the llama.cpp rounds.
- Model: `unsloth/Qwen3.5-4B-GGUF` @ `e87f176`, `Qwen3.5-4B-Q4_K_M.gguf`, sha256
  `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4`.
- Compiler: kotoba-lang/amu `017ed41f3ee23c419534dc7f4383ea98f27acc0a`, `bin/amu compile engine/serve.kotoba
  --source-path engine/src --runtime-profile amu-program-metal`.
- Comparison: llama.cpp `0.7.0 (build 11669, commit 620d2225c)`, Homebrew, `llama-server` on `127.0.0.1:18435`.
  It is used only as a reference (engine-plan D4).
- Harness: `engine/tools/serve-check.mts`, sha256
  `42c4b8e05600914022a3b4cb928d5848677581a02710e7dc0c316c5b6846c454`. The harness is a test client and is not on the
  serving path.

## Reproduce

```
node engine/tools/serve-check.mts --amu $AMU --model Qwen3.5-4B-Q4_K_M.gguf --out bench/results/2026-12-16-e4-serve
```

The harness exits 0 only if every case equals the oracle, every stream equals its non-streamed answer, and every
prompt's ids equal llama.cpp's.

## Correctness

Each prompt is sent twice, once streamed (SSE) and once not streamed.

- **Oracle:** the tokens the server logged for the request are compared with the E2 gate program
  (`bench/kernels/qwen35-metal/qwen35_metal.kotoba.in`, plain greedy decode). The gate program is built separately
  and run on the prompt ids the server logged. This comparison is the `r-api-openai` acceptance.
- **Prompt ids:** compared with llama.cpp's `/apply-template` and `/tokenize` on the same messages.
- **llama.cpp tokens:** llama.cpp's greedy tokens for the same prompt ids are shown as a matching prefix, for
  information only.

| Case | Route | Prompt tokens | Reply tokens | Finish | Stream = non-stream | Stream ends `[DONE]` | = engine oracle | Prompt ids = llama.cpp | llama.cpp token prefix |
| --- | --- | ---: | ---: | --- | --- | --- | --- | --- | ---: |
| gate-chat | chat | 34 | 32 | length | yes | yes | **yes** | yes | 13/32 |
| capital | chat | 24 | 2 | stop | yes | yes | **yes** | yes | 2/2 |
| system-ja | chat | 38 | 7 | stop | yes | yes | **yes** | yes | 7/7 |
| code | chat | 26 | 48 | length | yes | yes | **yes** | yes | 48/48 |
| multi-turn | chat | 41 | 8 | stop | yes | yes | **yes** | yes | 8/8 |
| thinking | chat (thinking on) | 19 | 48 | length | yes | yes | **yes** | yes | 48/48 |
| completion | `/v1/completions` | 7 | 24 | length | yes | yes | **yes** | yes | 24/24 |

On `gate-chat`, llama.cpp's greedy reply departs from the engine's after 13 tokens, with the same prompt ids. The
cause is not from the server: tokens equal the gate program's on all seven cases. A likely cause
(hypothesis, not measured here) is the two engines' different kernels and rounding near a close top-2.

Error replies (in `raw/results.json`, `api.errors`):

| Request | Reply |
| --- | --- |
| invalid JSON | 400 |
| wrong model | 404 |
| empty `messages` | 400 |
| prompt over the 512-token context | 400 |
| unknown path | 404 |

Process: `ps` shows `kusanagi-serve` with no child processes. `otool -L` lists only `/usr/lib/libSystem.B.dylib`.

## Latency (small benchmark)

Setup: the gate-chat prompt (34 tokens, thinking off), 128 tokens, streamed, three rounds per server. Both servers
ran one after the other in the same hour on the same GGUF. Time to first token is measured on the client, from
sending the request to receiving the first content chunk. Prompt time is the server's own `timings.prompt_ms`.
Decode rate is computed from the stream.

| Round | Engine TTFT ms | Engine prompt ms | Engine decode tok/s | llama-server TTFT ms | llama-server prompt ms | llama-server decode tok/s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 395.5 | 387.2 | 15.54 | 492.5 | 421.2 | 14.14 |
| 2 | 377.7 | 370.0 | 15.44 | 235.3 | 122.7 | 14.16 |
| 3 | 364.9 | 358.5 | 16.11 | 135.5 | 112.8 | 14.49 |

How to read these numbers:

- The host was busy. On a quieter host on 2026-11-16, the engine's plain decode of this model measured 41.6–45.8
  tok/s and llama.cpp 38.6 ([record](../2026-11-16-qwen35-decode-3/README.md)). Treat these rates as measured under
  load, not as either engine's speed.
- The engine's prompt time is its prefill in passes of up to 16 tokens through the decode kernels. llama.cpp
  prefills with GEMM. After its first round, llama.cpp's time to first token is lower.

## Raw data

`SHA256SUMS`:

```
3b39273951abbc69db83f3030024ab56ff902f158ea5ec5042ac9cd0bfc141ca  raw/results.json
16ee313b2402d6871bedd1178f5d72523ba06f58fd73f3266392cfdbedb0509a  raw/serve.stderr.txt
1bc88368c64d5fb29b33ac1645b9d4e9a7663770ab41e0caa9151411d217a4fa  raw/llama-server.stderr.txt
16b5657ecf24e97a09711dff1a634a9ad1045f1ace4aea369009d2a645d68cb4  summary.json
```

Raw files:

- `raw/results.json`: every request and reply (streamed chunks are summarized as text, usage, timings and the
  chunk count), the server's logged prompt ids and tokens, the oracle's output, llama.cpp's template, ids and
  tokens, the process tree, and the benchmark rounds with load averages.
- `raw/serve.stderr.txt`: the server's log, with one record per request (`serve-req`, `prompt-ids`, `greedy`).
