## ELI5
<!-- Explain in 2-3 plain sentences what changed, why it matters, and what is affected. -->

## Problem & Linked Issue
- Linear: `KOTOBA-XXXX` (Parent: `AWAI-XXXX`)
- Bot Item: `#XXXX`
- Problem statement:

## Before / After
- Before:
- After:

## DesignDecision & OSDK Receipt
- `decisionId` / `inputsDigest` / winning option (when applicable):
- `VALIDATE_ONLY` -> `VALIDATE_AND_EXECUTE` receipt digest (when applicable):
- `dataEqualsAuthority: false` / `proposalOnly: true`

## Testing & Golden Journey
- [ ] `node scripts/static-ratchets.mts --check` (all 7 canonical ratchets)
- [ ] `node --test scripts/static-ratchets.test.mts`
- [ ] `node scripts/perf-contract-murakumo.mts --check`
- [ ] `node --test scripts/perf-contract-murakumo.test.mts`
- [ ] Relevant `.awai/ci.json` checks (`economy-devnet`, `edn-files`, `macos-client-contract`, `packaged-node-economy`, `kotoba-operator`)
- Unmeasured scope (state explicitly as `unmeasured`; never coerce to `0` or `pass`):

## Performance Contract
- N=5 / 10N=50 queued job operation-count deltas (routing lookups/job, fleet polls, headroom >= 2 nodes preserved, offline fail-closed):
- Unmeasured items (keep explicitly as `unmeasured`; never coerce to `0` or `pass`):

## Risk & Rollback
- Failure modes & residual risk:
- Rollback procedure (single command or PR revert target):
- `requiresOwner`: `false` / `true` (reason)

## Handan Scope
- Linear: `KOTOBA-XXXX` / Scope: `codex:KOTOBA-XXXX`
