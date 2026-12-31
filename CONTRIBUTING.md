# Contributing to `kotoba-lang/murakumo`

Thank you for contributing to Murakumo, the fleet control plane for the Kotoba
inference and WASM lattice. Read [`AGENTS.md`](AGENTS.md) and
[`RULES.md`](RULES.md) alongside this guide before opening a pull request.

## 1. Scope & Issue Linkage

- **Owned organizations only (`JUN-1836`)**: Contributions apply only to
  `kotoba-lang`, `com-junkawasaki`, `cloud-itonami`, and `network-awai`. Never
  push to or mutate external repositories.
- **Linear issue linkage**: Every pull request must link a Kotoba Labs Linear
  issue (`KOTOBA-XXXX`, `AWAI-XXXX`, or `JUN-XXXX`), its parent issue when
  applicable, and its Handan scope (`codex:<ISSUE>`) using
  [`.github/pull_request_template.md`](.github/pull_request_template.md).
- **Small, reversible PRs**: Keep each pull request single-purpose with a
  documented rollback procedure (`git revert <merge-sha>`).

## 2. AI-Assisted Contribution Disclosure

- Disclose when an AI model or agent drafted or modified code, tests, or docs.
- Record the exact verification commands that were actually executed and their
  outcomes, plus any `DesignDecision` / OSDK receipt digest when applicable.
- Never fabricate test results or benchmarks. Keep unmeasured values explicitly
  typed and printed as `"unmeasured"` — never coerce them to `0` or `"pass"`
  (`AWAI-18`, `AWAI-4687`).

## 3. Contributor Credit

- Preserve factual attribution for humans and automated collaborators (for
  example `Co-Authored-By:` trailers using public `users.noreply.github.com`
  addresses and links to the originating issue or PR).
- Do not commit personal local home paths, private email addresses, or private
  network identifiers.

## 4. Engineering & Security Guardrails

Pull requests are checked against
[`contracts/ratchet-baseline.json`](contracts/ratchet-baseline.json) via
`node scripts/static-ratchets.mts --check`:

- **Zero `.sh` and zero `.mjs` scripts added (`ratchet-zero-sh-mjs`)**: Write
  new automation, verification scripts, and tests in erasable Node TypeScript
  (`.mts` / `.ts`) using Node 24+ built-ins or canonical `.kotoba`. Do not add
  JVM or unpinned `nbb` CI workflows (`AGENTS.md`, `JUN-290`).
- **No Hermes dependency (`KOTOBA-262`)**: Never add, fork, or depend on
  Hermes (hard-denied by `ratchet-unapproved-runtime-dep`). Historical files in
  `hermes/` remain retired, unread, and secret-free (`AWAI-4194`, enforced by
  `tools/edn-files/hermes-retired.test.mts`).
- **Secrets, keys, and PII (`ADR-0093`)**: Zero tokens, private keys, private
  IPv4 literals, local home paths, or real email addresses in new diffs
  (`ratchet-adr-0093-secrets-pii`). Nodes executing repository code must never
  hold publishing credentials ([`SECURITY.md`](SECURITY.md)). Never mutate
  port `8788`.
- **Scoped search (`AWAI-4545`)**: Avoid standalone `find`, `du`, `grep`,
  `egrep`, or `fgrep` in scripts and workflows; use `git ls-files`, `fd`, or
  `rg` on scoped paths (`ratchet-no-broad-find-grep-du`).
- **Unmeasured preservation (`AWAI-18` / `AWAI-4687`)**: Never coerce
  `unmeasured` or missing evaluation metrics to `0` or `"pass"`
  (`ratchet-unmeasured-not-zero`).
- **File size & runtime I/O**: Keep new source files at `<= 800` lines
  (`ratchet-max-file-lines`) and avoid synchronous filesystem/process I/O and
  polling timers in non-test runtime code (`ratchet-sync-io-and-polling`).
- **Dependency-free Node checks**: Keep verification runners and tests under
  `scripts/` using Node 24+ built-ins only (zero external npm dependencies and
  zero network calls).

## 5. Local Verification Commands

Run these checks before opening or updating a pull request (Node 24+):

```text
# 7 canonical static ratchets (monotonic baseline guard)
node scripts/static-ratchets.mts --check
node --test scripts/static-ratchets.test.mts

# Deterministic N=5 / 10N=50 routing/batch performance contract
node scripts/perf-contract-murakumo.mts --check
node --test scripts/perf-contract-murakumo.test.mts

# Existing repository Node checks (.awai/ci.json)
node --test tools/economy-devnet/en-devnet-loop.test.mts tools/economy-devnet/witness-canary-slashing.test.mts
node --test tools/edn-files/single-form.test.mts tools/edn-files/hermes-retired.test.mts
npm run test:macos-client
python3 -m py_compile macos-client/mlx-engine.py
cmp nixos/node.nix release/nixos-node.nix
git diff --check
```

## 6. Security Reporting & License

- Do not open public issues for suspected vulnerabilities. Use GitHub private
  vulnerability reporting as described in [`SECURITY.md`](SECURITY.md).
- Contributions are licensed under the [Apache License 2.0](LICENSE).
