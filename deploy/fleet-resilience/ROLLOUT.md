# Staged fleet rollout

Run the packaged CLI after `npm ci --prefix release`. Both entrypoints require a
private 0600 peer token file (`token-file`). Gateways may also set an optional
0600 `inbound-token-file` to separate inbound caller authentication from the
resident peer token (when omitted, inbound requests fall back to `token-file`;
peer `/topology` sync always uses `token-file`). When configuring an
`inbound-allowed-routes` allowlist, choose the entries to match the topology
mode:

- Static peers (no `topology-file`): use, for example,
  `["GET /health", "POST /v1/chat/completions"]`. Requests to unlisted routes
  such as `/jobs/*`, `/v1/images/generations` and `/topology` are rejected.
- Replicated topology (with `topology-file`): include both `GET /topology`
  and `POST /topology` together with the application routes the gateway
  serves. For example, use `["GET /health", "POST /v1/chat/completions",
  "GET /topology", "POST /topology"]` on each syncing gateway. This still
  requires the peer token for topology requests.

An authenticated request to an unlisted route receives HTTP 403
`route_not_allowed`. Omitting the allowlist preserves full-route behavior.
The deployment examples bind loopback and do not
expose a public service. Replace example model/bind values using `murakumo fleet ps`
and actual ComfyUI inventory. Declare a restart argv only after verifying it on
that host. Keep old processes running until private qualification passes.

Each host owns only its local backend and durable receipt directory. Bind a
resident to the node's restricted private interface only after private auth and
network policy checks. Configure two gateways with the same peer membership.
Do not share an execution backend between two residents. Shared text/image memory
uses one group. All production model writes must pass through their owning resident.

Qualification: `node --test test/fleet_resilience_test.mjs` verifies packaged code
with simulated HTTP backends. `MURAKUMO_TEST_SOURCE=1` runs canonical CLJK sources.
The image fixture checks transport only; run a real image canary and inspect the
artifact on each image lane before marking it available in the product.

Public migration is a separate gate: add origin authentication to the API Worker,
attach independently supervised connectors, verify the public text and image
paths, and change UI readiness and failure-lock settlement. Neither the examples
nor a running private resident establishes that gate.

Rollback: return Worker traffic to its previous configuration, drain resident
requests, then stop new gateway/resident services. Preserve receipts; never delete
unknown job records to make a retry pass. Restore legacy callers only after the
new residents stop accepting work. Do not restart or migrate a busy model.

## Rolling out a release and its settings (AWAI-4154, AWAI-4194)

`osdk/rollout.json` holds the settings, the hosts and the waves; `osdk/rollout-ops.mts` carries them out as
Ontology SDK Functions and Actions (`osdk/rollout-ontology.mts`). Run it from a checkout of `main` on a machine that
has ssh to the hosts, with Node 22.18 or later:

```
node osdk/rollout-ops.mts state                                   # read-only
node osdk/rollout-ops.mts validate                                # VALIDATE_ONLY: one receipt per host
node osdk/rollout-ops.mts roll-out --hosts zebulun,joseph --execute
node osdk/rollout-ops.mts roll-back --hosts zebulun --role resident --tag TAG --execute
```

`roll-out` changes a host only with an allowing receipt that is younger than 30 minutes and matches the release and
the config that run there. It then stops new work with the drain file, waits up to a minute for running work, saves the
old release and config next to themselves as `.before-TAG`, moves the durable records to `before-TAG/` beside the state
file (they are never deleted), restarts the one service and reads its health. If the service does not come up with the
new settings, everything is put back and the later hosts are not touched. A host is blocked, and unchanged, when its
service is not healthy, not supervised, busy for longer than a minute, needs other npm dependencies, or belongs to a
user this account may not act for.

What the settings do: a resident keeps job ids in memory only (`"replay-ledger-mode": "ephemeral-memory"`,
`"poi-receipts?": false`), a gateway keeps job ids to itself (`"private-job-ids?": true`), and a service with a single
operator key gets `"topology-trust-mode": "legacy-single-key"`, without which this release does not start.
**Do not send this release through `murakumo rollout` to a resident that still has a single operator key and no
such word:** that way ships the program only, and the resident would not start again.

After a roll-back to a durable resident, ids that ran while the memory ledger was in use are unknown to it.
