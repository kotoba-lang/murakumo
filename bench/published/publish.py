#!/usr/bin/env python3
"""Publish the benchmarks behind murakumo's performance numbers (AWAI-18).

murakumo does not state its speed in words. Every number on the README and the poster comes from a published benchmark:
a dated record under bench/results/ with its reproduction steps, its raw data and its harness, each pinned by sha256.

For each benchmark in SPECS this script:

* writes <id>.raw.sha256sums, one `sha256  path` line per file of the record's raw/ directory, sorted by path;
  rawDataSha256 is the sha256 of that file;
* writes <id>.harness.sha256sums, the same for the harness files as they were at the commit that added the record
  (read with `git show`, so a later change to the kernels does not change a published benchmark); harnessSha256 is the
  sha256 of that file;
* computes each metric from the raw files (median over the record's runs, rounded half up to one decimal) and writes
  <id>.json with the reproduction steps URL pinned to that same commit.

index.json lists every benchmark in the shape the owner-gates evaluator reads (benchmarkId, published,
reproductionStepsUrl, rawDataSha256, harnessSha256, metrics).

  python3 bench/published/publish.py          # write
  python3 bench/published/publish.py --check  # fail if anything on disk differs from what the records give
"""
import argparse
import hashlib
import json
import re
import statistics
import subprocess
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'bench/published'
REPO = 'https://github.com/kotoba-lang/murakumo'


def ns_rate(pattern, count_key, ns_key):
    """murakumo raw text: tokens per second from a line holding a token count and a time in nanoseconds."""
    def read(text):
        m = re.search(pattern, text, re.M)
        assert m, ('no timing line', pattern)
        return int(m[count_key]) / (int(m[ns_key]) / 1e9)
    return read


def mlx(field):
    def read(text):
        m = re.search(rf'^Averages: .*\b{field}=([0-9.]+)', text, re.M)
        assert m, ('no MLX averages line', field)
        return float(m[1])
    return read


def llama(n_prompt, n_gen):
    def read(text):
        rows = [r for r in json.loads(text) if r['n_prompt'] == n_prompt and r['n_gen'] == n_gen]
        assert len(rows) == 1, ('llama-bench rows', n_prompt, n_gen, len(rows))
        return float(rows[0]['avg_ts'])
    return read


def kapitsa(section):
    def read(text):
        return float(json.loads(text)['results'][section]['median_tps'])
    return read


E1_DECODE = ns_rate(r'^e1-ns .*decode-steps (?P<n>\d+) decode (?P<ns>\d+)$', 'n', 'ns')
E1_PREFILL = ns_rate(r'^prefill-ns tokens (?P<n>\d+) batch (?P<ns>\d+)\b', 'n', 'ns')
Q35_DECODE = ns_rate(r'^q35-ns .*decode-steps (?P<n>\d+) decode (?P<ns>\d+)$', 'n', 'ns')

SPECS = [
    dict(id='murakumo-2026-11-15-e2-decode', record='2026-11-15-e2-decode',
         commit='0c345d28c9e3a4c4f8f09b45e9dd996bda60446c', harness=['bench/kernels/qwen2-metal'],
         title='Qwen2.5-0.5B-Instruct decode, tokens/s, MacBook Pro M1 Max, loaded host, 3 interleaved rounds',
         metrics={
             'murakumo-decode-tps': ('murakumo-r*.txt', E1_DECODE),
             'mlx-8bit-p8-decode-tps': ('mlx-p8-r*.txt', mlx('generation_tps')),
             'llama-cpp-q8_0-tg128-tps': ('llama-r*.json', llama(0, 128)),
         }),
    dict(id='murakumo-2026-11-15-e3-f16-prefill', record='2026-11-15-e3-f16',
         commit='fbccfb3fbb673b221b11e672799119c6a5c5378f', harness=['bench/kernels/qwen2-metal'],
         title='Qwen2.5-0.5B-Instruct prefill of a 512-token prompt, tokens/s, MacBook Pro M1 Max, loaded host, '
               '5 interleaved rounds (murakumo 3 runs per round)',
         metrics={
             'murakumo-pp512-tps': ('murakumo-pp512-r*.txt', E1_PREFILL),
             'llama-cpp-q8_0-pp512-tps': ('llama-pp512-r*.json', llama(512, 0)),
             'mlx-8bit-pp512-tps': ('mlx-pp512-r*.txt', mlx('prompt_tps')),
         }),
    dict(id='murakumo-2026-11-16-qwen35-decode-3', record='2026-11-16-qwen35-decode-3',
         commit='03bd5c832b45596f22ed7e87a8de2db33e0c51d7', harness=['bench/kernels/qwen35-metal'],
         title='Qwen3.5-4B plain greedy decode of 128 tokens, tokens/s, MacBook Pro M1 Max, loaded host, '
               '3 interleaved rounds',
         metrics={
             'murakumo-q4_k_m-decode-tps': ('murakumo-tg128-r*.txt', Q35_DECODE),
             'llama-cpp-q4_k_m-tg128-tps': ('llama-tg128-r*.json', llama(0, 128)),
             'mlx-4bit-p8-decode-tps': ('mlx-tg128-r*.txt', mlx('generation_tps')),
         }),
    # Kapitsa's own harness is outside this repository (Kapitsa 0.2.36, fe6a17a, installed from its release
    # tarball); the record README holds its exact argv and pins, so the README is the hashed harness description.
    dict(id='murakumo-2026-11-15-e0-kapitsa', record='2026-11-15-e0-kapitsa',
         commit='e778e31bddcb9db11055eac18d2f1e775710701f', harness=['bench/results/2026-11-15-e0-kapitsa/README.md'],
         title='Qwen3.5-4B decode with Kapitsa 0.2.36 `kapitsa bench --model 4b --quick` (speculative, DFlash2 '
               'drafter, T 0), tokens/s, MacBook Pro M1 Max, loaded host',
         metrics={
             'kapitsa-4b-speculative-greedy-decode-tps': ('kapitsa-bench-auto.json', kapitsa('decode_greedy')),
         }),
]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def one_decimal(x):
    return float(Decimal(repr(x)).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP))


def git(*args):
    return subprocess.run(['git', '-C', str(ROOT), *args], check=True, capture_output=True).stdout


def harness_files(commit, paths):
    out = {}
    for p in paths:
        names = git('ls-tree', '-r', '--name-only', commit, '--', p).decode().splitlines()
        assert names, ('harness path missing at commit', commit, p)
        for name in names:
            out[name] = git('show', f'{commit}:{name}')
    return out


def sums(files):
    return ''.join(f'{sha256(data)}  {name}\n' for name, data in sorted(files.items())).encode()


def build(spec):
    raw = ROOT / 'bench/results' / spec['record'] / 'raw'
    raw_files = {str(p.relative_to(ROOT)): p.read_bytes() for p in sorted(raw.iterdir()) if p.is_file()}
    raw_sums = sums(raw_files)
    harness_sums = sums(harness_files(spec['commit'], spec['harness']))
    metrics, runs = {}, {}
    for name, (glob, read) in spec['metrics'].items():
        paths = sorted(raw.glob(glob))
        assert paths, (spec['id'], glob)
        values = [read(p.read_text()) for p in paths]
        runs[name] = dict(files=[str(p.relative_to(ROOT)) for p in paths], values=[round(v, 3) for v in values])
        metrics[name] = one_decimal(statistics.median(values))
    record = f'bench/results/{spec["record"]}'
    manifest = dict(
        benchmarkId=spec['id'], published=True, title=spec['title'],
        reproductionStepsUrl=f'{REPO}/blob/{spec["commit"]}/{record}/README.md',
        recordCommit=spec['commit'], record=record,
        rawDataSha256=sha256(raw_sums), rawDataSums=f'bench/published/{spec["id"]}.raw.sha256sums',
        harnessSha256=sha256(harness_sums), harnessSums=f'bench/published/{spec["id"]}.harness.sha256sums',
        harnessPaths=spec['harness'],
        metricRule='median over the runs listed in runs, rounded half up to one decimal; tokens per second',
        metrics=metrics, runs=runs)
    return {
        f'{spec["id"]}.raw.sha256sums': raw_sums,
        f'{spec["id"]}.harness.sha256sums': harness_sums,
        f'{spec["id"]}.json': (json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode(),
    }, manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    files, index = {}, []
    for spec in SPECS:
        out, manifest = build(spec)
        files.update(out)
        index.append({k: manifest[k] for k in ('benchmarkId', 'published', 'reproductionStepsUrl', 'rawDataSha256',
                                                'harnessSha256', 'metrics')})
    files['index.json'] = (json.dumps(dict(schema='murakumo.published-benchmarks.v1', benchmarks=index),
                                      indent=2, ensure_ascii=False) + '\n').encode()
    bad = []
    for name, data in sorted(files.items()):
        path = OUT / name
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                bad.append(name)
        else:
            path.write_bytes(data)
    if bad:
        sys.exit('published benchmark files differ from the records: ' + ', '.join(bad))
    for b in index:
        print(b['benchmarkId'], json.dumps(b['metrics']))


if __name__ == '__main__':
    main()
