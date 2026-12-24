# Fleet intent (`murakumo spec`) — ADR-2610071730 P1

The fleet is managed in three layers, by rate of change (root ADR-2610071730):

| layer | what | written by | travels by |
|---|---|---|---|
| L1 intent | models, classes (template + model + replicas + eligibility), trusted node DIDs, pinned versions | the operator, signed | the signed topology's gossip (`:8796`), schema 1 + `spec-version 2` keys |
| L2 observed | each node's own health, workloads, versions, with a timestamp | each node, its own entry only | HTTP self-report (today: the itonami peer `:7420`; P2: resident `/health`) |
| L3 placement | which node runs which class | every node, with the same function | computed, settled by quorum leases (P3) |

Git is an audit mirror of L1 at most. Fast-changing state never goes through git or an operator signature.

## Files

- `deploy/fleet-topology.json` — the reviewed **source payload** (bare), the input of `murakumo topology sign`.
- `deploy/fleet-topology.signed.json` — a mirror of the live **signed** document (audit copy; revision 2026100604).
- `deploy/fleet-intent.draft.json` — the spec-version 2 intent draft, unsigned.

## Commands (read-only)

```
murakumo spec draft [--override node:class:key=value] [--out F]   intent draft from topology + fleet.edn + live L2
murakumo spec lint  F                                              validate the spec-version 2 keys
murakumo spec plan  F                                              placement over live observations
murakumo spec drift F                                              declared vs declared vs observed
murakumo spec mesh  F --node N                                     itonami peers.edn for N from L1 trust
```

Signing and publishing stay `murakumo topology sign` / `POST /topology` by the operator.

## Rules

- **Wire compatibility.** Running residents accept only `schema 1` and ignore unknown keys
  (`replicated_topology/validate!`), so the intent is extra keys of the schema-1 payload.
  `test/murakumo/fleet/spec_test.cljk` asserts the resident's validator accepts a spec-version 2 payload.
- **No argv in the spec.** A class names a template from the closed set in `murakumo.fleet.spec/templates`;
  strings that look like commands or absolute paths are rejected.
- **Stale is unknown.** An observation older than the TTL (5 min) makes a node ineligible, never healthy.
- **Pins** carry today's per-node roles through the migration; placement keeps a pinned node first while it is eligible.
- **Members.** A trusted host without a resident (e.g. the operator's agent host) is a `trust` entry with `"role": "member"`.

## L2: resident observations (P2)

Each resident signs its own observation with a per-node ed25519 key (`<state-file>.node-key`, 0600, did:key):
lanes, host memory pressure / free % / swap / TCP TIME_WAIT / ephemeral floor, launchd state of the workload units
(`com.murakumo.mishima`, `com.murakumo.comfy`, `cloud.itonami.agent.peer`, `com.murakumo.resident`,
`com.murakumo.kotoba-mesh`), the model files the intent names (present / size), its release hash, the topology
revision it holds. It refreshes every probe interval and gossips with 3 peers every 10 s along the topology's node list,
so **any resident answers `GET /observations` for the whole fleet**. That endpoint (and `GET /observation`) is served
without the fleet token — signed, health only, on the tailnet bind; everything else still needs the token.

Merge rule (`observation/accept`): signature must verify against the did it names; the first did seen for a node is
pinned (`<state-file>.observation-pins.json`) and a different key is refused; newer `at` wins; entries older than 15
min are dropped and ones dated more than 2 min ahead are refused.

`murakumo spec plan|drift` read L2 from the first resident that answers and fall back to the itonami peers for hosts
without a resident (`L2 sources: …` is printed).

## Convergence (P3a)

Every resident computes, from the signed intent and the fleet's L2, the placement every node computes and the plan for
its own share (`murakumo.fleet.spec/converge-plan`): `ok`, `start`, `needs-lease`, `blocked`. The plan is published in
the node's signed observation (`payload.converge`); `murakumo spec converge F` lists every node's plan.

A resident **acts** only when the signed intent says so for it:

```json
"converge": {"mode": "enforce", "nodes": ["zebulun"]}
```

and then only on `start` steps: a class the operator **pinned** to this node, whose template unit is installed but not
running, by fixed argv (`launchctl enable` + `bootstrap`, or `kickstart`), at most once per unit per 30 min. It never
stops, evicts or renders a unit. Rendezvous-placed (unpinned) shares are `needs-lease` until P3b settles them with quorum
leases. macOS only for now; Linux residents publish their plan and do not act.

Without `classes` in the signed intent (today's revision 2026100604) every resident reports mode `none` and does nothing.

## Quorum leases (P3b)

Shares that placement assigns by rendezvous (not pinned) are settled with quorum leases on the same signed voters as the
jobs (`policies.job-voters`; the voters serve `/leases/…` with the fleet token). A lease is `{node class slot epoch
until}`; it lives in a chain of single-decree Paxos registers `l_<sha256(class)>_<slot>_<epoch>` (the jobs acceptor),
because a single decree is write-once:

- `acquire`: ask the voters for the highest accepted epoch (hint), learn that epoch's value (completing a partial
  accept), then renew (holder, < 10 min left), take over (other holder, past `until` + 60 s), report the holder, or claim
  an open epoch. A lost race adopts the other value. Preempted rounds retry with backoff.
- TTL 15 min; the holder trusts its lease until `until − 60 s`; voters keep the last 3 epochs per slot.
- Two of three voters down: nothing is acquired or renewed and no node starts an unpinned share (fail closed).

A resident takes leases only when the signed intent enforces convergence for it and it can act (macOS). A held lease
turns the share's `needs-lease` step into `start`; the plan publishes `converge.leases` (holder, epoch, until).

Still to do: rendering a missing unit from its template, and eviction (stopping a running share that is no longer
placed) — the two operations that remove capacity — after leases have run on the fleet.

## kubectl-shaped CLI (P4)

```
murakumo get nodes [-f F]            STATUS (Ready/NotReady/Stale), lanes, pressure, free, topology revision, release, converge mode
murakumo get classes -f INTENT       per class: wanted / placed / running / short, placed nodes
murakumo get leases                  the leases nodes report (holder, epoch, until)
murakumo describe node NAME          one node's signed report in full (host, lanes, units, models, plan, leases)
murakumo diff -f INTENT              what applying INTENT changes against the live signed payload
                                     (--token-file T fetches it from a resident; default: deploy/fleet-topology.signed.json)
murakumo cordon|uncordon NAME -f F   mark the node out of placement in the intent file (revision +1)
murakumo apply -f INTENT [--dry-run] --private-key-file K --token-file T [--to URL]
murakumo rollout status              release and topology revision spread across residents
```

Reads come from every resident's signed report (newest verified per node); nothing uses ssh. `apply` is the only
write: it runs the resident's schema-1 validator and the spec-version 2 linter, refuses a revision that does not
advance past the live one, signs with the operator key, POSTs to one resident with the fleet token and follows the
residents' reports until every one holds the new revision (gossip carries it).

## Staged self-update (P5a)

The signed intent pins the resident release and the waves:

```json
"agents": {"resident": {"sha256": "<node.mjs sha256>", "package-sha256": "<package.json sha256>",
                        "waves": [["zebulun"], ["issachar", "levi"], ["benjamin", "joseph", "naphtali"]],
                        "settle-ms": 300000, "urls": ["https://…/node.mjs"]}}
```

Each resident finds its wave and upgrades only when every node of every earlier wave reports the target release, all
lanes ready, and a process up for `settle-ms` (health gate); an unhealthy wave stops the rest. Bytes come from peers
first (`GET /release/<sha256>`: a peer running the target or holding it in cache), then the intent's `urls`; they are
kept only when their sha256 is the pinned one. Applying = drain, wait for in-flight work, atomic replace of the release
file, marker, exit 0; the supervisor (launchd KeepAlive / systemd Restart=always) starts the new release, which removes
the drain and reports `rollout.updated`. A different `package-sha256` blocks (dependencies are not shipped).
Rollback = the previous sha256 at a higher revision.

Gate details: an earlier-wave report counts only while younger than 2 min (a resident that crashed after reporting
healthy does not open the next wave). Draining never replaces under in-flight work: past 10 min the attempt fails, the
drain is removed and the next tick retries. The resident's release directory must be writable by the resident (the
systemd unit lists `/opt/murakumo/release` in `ReadWritePaths` and uses `Restart=always`). `apply` and `rollout plan`
validate `agents.resident` (64-hex sha256, waves of intent nodes, positive `settle-ms`, https `urls`); `rollout status
-f INTENT` reports success only when every node runs the intent's release at its revision. `rollout push` sends the
fleet token only to a resident endpoint the topology validator accepts.

```
murakumo rollout plan -f INTENT --release release/node.mjs --waves "zebulun;issachar,levi;benjamin,joseph,naphtali"
murakumo rollout push --to http://<resident>:8796 --token-file T release/node.mjs     # seed one cache; peers spread it
murakumo apply -f INTENT --private-key-file K --token-file T
murakumo rollout status                                                               # per-node state, wave, reason
```

## Operator quorum on the intent (P5b)

A resident configured with several operator keys and a threshold accepts a topology only when at least `k` DISTINCT
configured keys signed its payload; no single operator key can change the fleet's intent alone (the configured
keys must be distinct public keys — one key under two ids is refused at start):

```json
"topology-public-keys": {"jun": "/var/lib/murakumo-resident/op-jun.pub", "ops2": "…", "ops3": "…"},
"topology-threshold": 2
```

The two ways of trusting an intent never mix, and a resident refuses to start instead of falling back (AWAI-4194):

- `topology-threshold` without `topology-public-keys`, a quorum next to `topology-public-key-file`, or two key ids
  that read the same;
- a single `topology-public-key-file` without `"topology-trust-mode": "legacy-single-key"`. With it the resident
  starts and logs a warning, because one operator key can then change the fleet;
- a single key when the stored topology file already carries two or more operator signatures.

**Before upgrading a resident or gateway that still uses a single key,** add `"topology-trust-mode": "legacy-single-key"`
to its config. Older releases ignore the setting, so it can be added first. A quorum document carries
`"signatures": [{"key": "<id>", "signature": "…"}]` (a legacy `signature` counts for the key it verifies against):

```
murakumo topology sign   --input INTENT --output DOC --private-key-file K1 --key-id jun
murakumo topology cosign --document DOC --private-key-file K2 --key-id ops2      # on the second operator's machine
murakumo apply -f INTENT --signed DOC --token-file T
```

Moving the live fleet to a quorum is an operator change to each resident's config (distribute the public keys, set the
threshold) and must keep the current key among them so the running revision stays valid.
