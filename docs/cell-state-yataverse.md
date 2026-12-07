# Cell state to Yataverse: container stdout, signed CID, readback

Tracked in [AWAI-425](https://linear.app/kotobalabs/issue/AWAI-425) for
[AWAI-297](https://linear.app/kotobalabs/issue/AWAI-297). AWAI-297 accepts
this: an itonami app runs in a container with no host volume, writes its
state to Yataverse (`https://yataverse.com/ipfs/<cid>`, network-awai-apex
ADR 0050), and a different node reads that CID back. ADR 0010 §2.7 option A
puts the node agent between the container and Yataverse, and the channel is
the container's stdio.

This page records how the existing pieces join up, the one fact that joins
them, and what has not been run yet. It adds no runtime code.

## What already exists

- **Container with no host volume.** [Cell run](cell-run.md) step 5 starts
  the checked image by ID with
  `run --rm --pull never --network none --read-only`. It passes no `-v` or
  `--mount`, so the container has no host volume and no network. The
  container can send state out only on stdout.
- **Stdio channel, one shot.** With an input, the agent runs `run -i` and
  writes the input to the container's stdin (JUN-298). The agent reads
  stdout back, up to 16 KiB within 10 s.
- **Signed output CID.** The node signs an `itonami.receipt/1` whose
  `output` field is the CID of those stdout bytes.
- **Verified bytes on the host.** In capture mode the node also prints the
  stdout bytes. The native verifier in [job output archive](job-output-archive.md)
  checks the receipt signature and that the bytes match the signed CID, then
  stores them in a private block store.
- **Yataverse write and readback.** network-awai/app-itonami-yataverse #242
  (9f88a5f) wrote a block with `yataverse put`, checked its signed storage
  receipt, and read it back by CID from a separate process. No container
  was involved.

## The joining fact: the receipt's CID is the Yataverse CID

The agent computes `output` as
`digest-cid("sha256:" + sha256(stdout), 85)`: CIDv1, codec raw (`0x55`),
sha2-256, base32 lower case. Yataverse `cidFor(bytes, 0x55)` uses the same
layout, and `yataverse put` stores a raw block by default. So for the same
bytes the two CIDs are equal:

| Bytes | Native agent `output` (cell-run, 2026-10-24) | Raw CIDv1, independent |
|---|---|---|
| honest cell stdout | `bafkreig5gh2rdlgk55lmrrtnrfnfmnwp4kk5ijdefhhu77ynmxw7ixq5i4` | equal |
| impostor stdout | `bafkreicbcotf7c3tkl3fcllsknbo62gnnd6jthjbifeuqofq2jo4pls5ri` | equal |

`test/native/cell_output_yataverse_cid_test.py` checks this from the
recorded native results. It uses the standard library only:

```sh
python3 -I test/native/cell_output_yataverse_cid_test.py -v
```

Negative control: a copy of the test that reads a `cell-run.md` with one
changed CID character fails `test_native_output_cids_equal_yataverse_raw_cids`.

So a reader needs no new CID scheme or mapping. A node that holds a
verified receipt fetches `/ipfs/<output>` and checks only:

1. The receipt signature and the signer's DID (existing receipt checks).
2. That `yataverse get` returned bytes whose recomputed CID is `output`.
   The client already verifies this.
3. That the writer followed the put rules below before it reported the
   state as stored.

## Path to the AWAI-297 run

1. Node A runs the cell. The input carries any previous state on stdin, and
   the cell writes its new state block to stdout. The cell runs with no
   host volume.
2. Node A signs the receipt. In capture mode the native verifier checks the
   bytes against the signed `output`.
3. The host operation on node A puts exactly those bytes, under the put
   rules below.
4. Node B has only the signed receipt. It reads `/ipfs/<output>`, checks
   the CID, then checks the receipt signature against node A's DID.

## Put rules

A put to `yataverse.com/ipfs` is public and cannot be taken back.

1. **Before sending.** Compute the raw CIDv1 from the exact bytes that will
   be sent, and compare it with the receipt's `output`. On a mismatch, send
   nothing.
2. **After sending.** Check the storage receipt, and require the returned
   CID to equal the receipt's `output`. On a mismatch, or when the storage
   receipt fails, do not report success. Record that the sent block may
   remain on the public plane, with its CID, the time and the reason. A
   mismatch after sending does not mean nothing was stored.

## Public-state boundary

- Only state meant to be public may go to public IPFS
  (`yataverse.com/ipfs`).
- Private state is out of scope for this path, even when encrypted.
- Until the owner decides otherwise, external writes on this path use
  synthetic data only.

## Not run, and what it still needs

- **No container runtime on 21mbp (2026-12-07).** Podman's
  `podman-machine-default` is registered, but its disk image
  (`podman-machine-default-arm64.raw`) and SSH identity are missing. The
  Docker socket is absent. Recreating the machine makes a new VM disk, which
  needs the execution gate or the owner. The Lima VMs on the host belong to
  other tasks and were not used.
- **No host operation for step 3 yet.** It must not add new shell or raw
  JavaScript tooling under kotoba-lang (root AGENTS.md), and `.mjs` does not
  run on 21mbp. The Yataverse CLI is `.mjs` today. Which runner performs
  step 3 is an open choice: a `.mts` wrapper, the Yataverse MCP tool, or a
  native client once TLS exists.
- **Private state has no path yet.** The public-state boundary above keeps
  it off `yataverse.com/ipfs`, encrypted or not. Where private state goes is
  not decided here.
- **One-shot stdio only.** Each run moves one input and one output of at
  most 16 KiB. A resident two-way channel is not built (KOTOBA-204 spawn
  and TCP).
- **No head.** No signed kotobase commit and no `:app/head` entry on the
  append-only log (AWAI-299, AWAI-300) is written. A stored block is bytes,
  not the app's current state.
