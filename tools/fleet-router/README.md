# tools/fleet-router

The TypeScript router that serves the live `qwen4-35b-a3b` fleet on dan-lan
(`127.0.0.1:18230`, reached through the Cloudflare tunnel and the Orca gateway).

| File | Role |
| --- | --- |
| `router.mts`, `router-service.mts` | Router and its HTTP service |
| `kekkai-gate.mts` | Kekkai admission gate (ADR 0054 Phase A) |
| `node-7735hs.mts` | AMD Ryzen 7 7735HS node profile and preflight |
| `dan-fleet-supervisor.mts` | launchd entry point: SSH forwards to the peers, then the router |
| `deploy/dan-lan/` | The router config and LaunchAgent as deployed, plus the tunnel table's shape |
| `deployed.mts` | Repo path -> host path map, sha256 check, dead-file record |

## Deploy and check

Everything under `deployedFiles` in `deployed.mts` is copied byte-for-byte to
`dan-lan:~/Library/Application Support/MurakumoInference/router/`. Keep the
previous file in `backups-pre-*/` on the host before you copy, restart with
`launchctl kickstart -k gui/<uid>/cloud.murakumo.inference.router`, then:

```
node tools/fleet-router/deployed.mts verify   # read-only sha256 comparison over ssh
```

Not in git, by design: `tunnels-dan-lan.json` (LAN addresses; shape in
`deploy/dan-lan/tunnels-dan-lan.example.json`), the signed Kekkai netmap, and the
secret files (`origin-token`, `cloudflare-tunnel-token`, `ssh-key`, `known_hosts`),
which the supervisor reads by path only (ADR-0093).

The old `.mjs` routers and their `.bak` copies are still on the host and run by
no process. They are listed with sha256 in `deadFiles`; they are not removed,
because no byte copy of them is in git.

## Tests

```
node --test tools/fleet-router/router.test.mts tools/fleet-router/supervisor.test.mts
```

CI runs both (`fleet-router` job in `.github/workflows/ci.yml`).
