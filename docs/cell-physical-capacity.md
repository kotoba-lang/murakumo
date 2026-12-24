# Cell physical-pool capacity proposal

AWAI-126 adds `cell-capacity-reason` to compose existing cell eligibility
with a fresh, verified physical-pool snapshot and one resource dimension.
The five integer inputs are qualified capacity, host control reserve, all
committed host and guest reservations, bounded unmanaged usage, and candidate
demand. Missing, negative, unsafe integer, malformed and zero-demand inputs
are refused. Subtraction is checked at each step to avoid overflow. A demand
exactly equal to the remaining capacity can be proposed. This physical-pool
path also requires an observed pressure value of 1, 2 or 4 and a valid
maximum (1, 2, 4, or 0 for the existing default). Missing or unsupported
pressure is refused even though legacy eligibility permits missing pressure.

This is a pure decision boundary, not a live inventory, reservation allocator,
dispatcher or launch permit. The caller must independently authenticate the
snapshot, bind it to the correct physical parent, aggregate all host/VM
reservations, and call this for **every** required resource dimension
(`cell-proposal-reason` below does that, and checks consent). The caller must
also enforce model/runtime qualification, network and deadline policy. A host must commit and fence a durable reservation and
enforce resource limits before starting work. Concurrent proposals do not
reserve capacity. Existing callers are not yet wired to this new function.
In particular, current Mac memory-pressure percentages do not establish the
absolute allocatable RAM or committed reservations required as input.

## Consent and the proposal path (ROLL-31)

`cell-proposal-reason` is the answer to build an Itonami cell's eligibility
vector from: `proposal-bit` turns it into the 1 or 0 that `placement` reads. It
checks, in this order, the node owner's opt-in grant, then node state, class,
pressure and pool freshness, then every resource dimension (five amounts each).

The grant must be verified, not revoked, issued in the past, not expired, and
name exactly this node and this runtime class. An absent, partial or malformed
grant is a refusal (`consent/...`). There is no wildcard and no default grant,
and a refused node is not used to fill a shortfall, not even when it is pinned.
The host still verifies the grant's signature and passes the facts it read.

`cell-eligible-reason` and `cell-capacity-reason` do not know about consent, so
do not feed them to `placement` directly. The legacy `.cljk` scheduler
(`src/murakumo/fleet/spec.cljk`) does not call this path yet.

## Gate

The source-unity native gate includes cell lifecycle, existing eligibility,
freshness, exact-fit, shortage, malformed and stale/future cases. It compiles
the actual sources and requires two mutations to fail: one bypasses the demand
check, the other the consent check:

```sh
AMU_ROOT=/path/to/pinned/aarch64-linux-static-root.elf \
TSUKASA_SOURCE=/path/to/pinned/tsukasa \
  ./scripts/check-cell-capacity-native.sh
```

Use verified source revisions; the test gate is not proof of authenticated
telemetry, real reservations, distributed exclusion or successful inference.
