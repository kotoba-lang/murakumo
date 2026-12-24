Vulnerability reports go to this repository again, and two libraries now refuse where they used to allow.

**1. Reporting address.** `SECURITY.md` sent reporters to `kotoba-lang/security`, which answers 404. It now links this repository's own advisory form (private reporting is enabled) and states response-time targets and supported versions. `scripts/ci/check-security-policy.mts` runs on changes and once a week, and fails if a linked repository does not answer 200.

**2. Component authority (`lib/kotoba.kototama`).** Admission with no authority configured quietly used lease epoch 1. It now needs `:lease-epoch-source` or an explicit `:lease-epoch`; a nil source is refused even when a fixed epoch is also given. `epoch-source` takes an optional `:max-silence-ms`, after which an authority that has not been heard from denies. There is no default limit, because Murakumo sends events only on change; leases still expire after 30 s.

**3. Rate-limit tokens (`lib/kotoba.kotobaProtocol`).** `redeem` now takes the challenge and the parties instead of a digest from the caller. It refuses an issuer that is also the origin, a missing or blank organisation, a key id that is not pinned, a digest that does not match the challenge, and new tokens when the spent set is full. The linkage audit also sees renamed and nested fields.

**Behaviour change:** callers of `redeem` must pass `:challenge`, `:parties`, `:key-ids` and `:digest-fn`. I found no caller in this repository besides the tests. No RFC 9578 cryptography is added here: it stays injected, and without it every token is refused.

## Tests

- `kotobaProtocol` portable suite: 154 tests, 790 assertions, 0 failures. Removing each of the six fixes in turn makes its own test (`r3-n1` to `r3-n6`) fail.
- `kototama`, run once on the JVM from a temporary `.cljc` copy (Clojure 1.12.0, 2026-12-24), since CI does not run these: authority 6 tests, HTTP 2, daemon 2, grant 9, all passing. With the old sources the new tests fail, and the old adapter reached the linker 4 times without an authority.
- Security policy check: 5/5, and the live check passes. The old `SECURITY.md` is refused with five problems, including the 404.
- `scripts/check-libraries.mjs` fails on "every catalog package must have a checked import inventory". This change does not touch the catalog or any import inventory.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
