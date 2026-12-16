# Published benchmarks

murakumo does not state its speed in words (Linear AWAI-18). Every performance number on the README and the poster
is a metric of one of the benchmarks here, and nothing else is quoted.

Each benchmark is one JSON manifest:

| Field | Meaning |
| --- | --- |
| `reproductionStepsUrl` | the record README (engines, versions, exact argv, host, load), pinned to the commit that added it |
| `rawDataSha256` | sha256 of `<id>.raw.sha256sums`, which lists the sha256 of every file in the record's `raw/` |
| `harnessSha256` | sha256 of `<id>.harness.sha256sums`, the harness files as they were at that commit |
| `metrics` | each a median over the runs in `runs`, computed from the raw files, rounded half up to one decimal (tok/s) |

The Kapitsa benchmark uses Kapitsa's own harness (Kapitsa 0.2.36, not in this repository); its record README holds the
exact argv and pins and is the hashed harness description.

[`publish.py`](publish.py) writes every file here from the records, and `--check` fails if any file differs:

```
python3 bench/published/publish.py --check
```

| Benchmark | Metrics (tok/s) |
| --- | --- |
| [murakumo-2026-11-15-e2-decode](murakumo-2026-11-15-e2-decode.json) | murakumo 292.6, MLX 8-bit (`-p 8`) 252.4, llama.cpp 168.9 |
| [murakumo-2026-11-15-e3-f16-prefill](murakumo-2026-11-15-e3-f16-prefill.json) | murakumo 8627.1, llama.cpp 8667.8, MLX 8-bit 6029.8 |
| [murakumo-2026-11-16-qwen35-decode-3](murakumo-2026-11-16-qwen35-decode-3.json) | murakumo 44.0, llama.cpp 38.6, MLX 4-bit 55.5 |
| [murakumo-2026-11-15-e0-kapitsa](murakumo-2026-11-15-e0-kapitsa.json) | Kapitsa speculative 106.3 |

All are loaded-host figures from one MacBook Pro M1 Max (2026-11-15/16). They are observations of one host and one
build each, not a ranking.
