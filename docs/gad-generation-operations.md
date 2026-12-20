# gad generation operations runbook

Scope: the owned `gad` generation host and its public consumer surfaces. This
runbook is secret-free. Never paste `/etc/murakumo-generation.env`, bearer tokens,
or provider keys into logs, issues, PRs, or probe output.

## Current service shape

`gad` runs the generation stack on the Radeon 8060S APU:

| unit | role | listener | expected state |
|---|---|---|---|
| `comfyui.service` | ComfyUI 0.34.0, image/video graphs | `0.0.0.0:8188` | enabled, active |
| `murakumo-generation.service` | `/healthz`, generation jobs, model inventory | `127.0.0.1:8081` | enabled, active |

`comfyui-034`, `comfyui-h3`, and `murakumo-comfy-openai-bridge` are installed but
disabled. Do not start them unless a specific model/workload requires them; on a
single 51 GiB APU, starting an extra ComfyUI can evict the active instance.

The generation API reads `/etc/murakumo-generation.env` through systemd. The
file is intentionally not reproduced here. Its non-secret shape and current
values are observable through systemd and `/healthz`.

## Inventory and health probe

Run from a workstation with SSH access to `gad`:

```sh
python3 scripts/generation_ops_probe.py --dry-run
python3 scripts/generation_ops_probe.py
```

Run directly on `gad`:

```sh
python3 scripts/generation_ops_probe.py --local
```

The probe checks:

- `comfyui` queue and `/object_info` checkpoint/CLIP inventory;
- `murakumo-generation` `/healthz` and authenticated `/v1/generation/jobs?limit=5`;
- `https://oppai.fans/api/health` and `/api/image-models`;
- `https://shinshi.club/api/health`.

The authenticated jobs call reads the token only inside the `gad` process and
never emits it. The probe exits non-zero only when a continuity check fails.
Use `--require-public-generation` for a strict gate that also requires public
`douga.configured=true` and every public catalog model to have `ready>0`.

Equivalent direct commands:

```sh
ssh gad 'systemctl show comfyui murakumo-generation \
  -p Id -p ActiveState -p SubState -p UnitFileState -p MainPID -p NRestarts --no-pager'
ssh gad 'ss -ltnp | grep -E ":(8188|8081)\\b"'
ssh gad 'curl -fsS http://127.0.0.1:8081/healthz'
ssh gad 'curl -fsS http://127.0.0.1:8188/object_info'
ssh gad 'set -a; . /etc/murakumo-generation.env; set +a; \
  curl -fsS -H "Authorization: Bearer $MURAKUMO_GENERATION_TOKEN" \
  "http://127.0.0.1:8081/v1/generation/jobs?limit=5"'
```

Do not paste the last command's shell expansion into a transcript; use the
Python probe or pipe the result through a JSON summarizer.

## Start, stop, and restart

Inspect the queue and jobs before restarting. Never restart while a job is
running or pending unless it is an emergency and the operator accepts losing
the active work.

```sh
ssh gad 'curl -fsS http://127.0.0.1:8188/queue'
ssh gad 'set -a; . /etc/murakumo-generation.env; set +a; \
  curl -fsS -H "Authorization: Bearer $MURAKUMO_GENERATION_TOKEN" \
  "http://127.0.0.1:8081/v1/generation/jobs?limit=10"'
```

Safe restart order:

1. Restart and wait for ComfyUI first. ComfyUI takes several seconds to load
   Python and bind `8188`.
2. Confirm `8188` and `/object_info` show the expected checkpoints and CLIPs.
3. Restart `murakumo-generation`.
4. Wait for `8081`, `/healthz`, and a live `/v1/generation/image-models` response.

```sh
ssh gad 'sudo -n systemctl restart comfyui'
ssh gad 'for i in $(seq 1 30); do \
  curl -fsS http://127.0.0.1:8188/queue >/dev/null 2>&1 && break; sleep 2; done'
ssh gad 'sudo -n systemctl restart murakumo-generation'
ssh gad 'curl -fsS http://127.0.0.1:8081/healthz'
```

The generation API caches the ComfyUI model inventory for 60 seconds. If it is
restarted while ComfyUI is still binding, it can briefly report
`source=static-fallback` and only `animagine-xl-4.0`; wait for the TTL and verify
that it returns `source=comfyui` and both Extreme-backed checkpoints.

Start/stop for a controlled maintenance window:

```sh
ssh gad 'sudo -n systemctl stop murakumo-generation comfyui'
ssh gad 'sudo -n systemctl start comfyui murakumo-generation'
```

Stop the public-facing generation API before stopping ComfyUI when possible so
callers receive a bounded failure rather than a connection reset.

## Model inventory and Extreme paths

Expected symlinks under `/home/gad/models`:

```text
checkpoints-extreme -> /mnt/gad-extreme-ro/murakumo-models/checkpoints
text_encoders-extreme -> /mnt/gad-extreme-ro/murakumo-models/text_encoders
```

ComfyUI reads `/home/gad/ComfyUI-034/extra_model_paths.yaml`. The expected live
inventory is:

- checkpoints: `animagine-xl-4.0.safetensors`, `ltxv-2b-0.9.6-distilled-04-25.safetensors`;
- text encoder: `t5xxl_fp8_e4m3fn_scaled.safetensors`.

Check the symlinks without changing them:

```sh
ssh gad 'ls -la /home/gad/models /mnt/gad-extreme-ro/murakumo-models/{checkpoints,text_encoders}'
ssh gad 'curl -fsS http://127.0.0.1:8188/object_info'
```

Do not copy model weights onto the root filesystem to fix a path issue. Restore
the symlink or the Extreme mount instead; root is intentionally tight.

## Logs and failure visibility

```sh
ssh gad 'systemctl status comfyui murakumo-generation --no-pager'
ssh gad 'journalctl -u comfyui -n 120 --no-pager'
ssh gad 'journalctl -u murakumo-generation -n 120 --no-pager'
ssh gad 'ss -ltnp | grep -E ":(8188|8081)\\b"'
ssh gad 'df -h / /mnt/gad-extreme-ro'
```

The generation API reconciles stranded jobs from `/home/gad/.murakumo/generation/jobs.json`
on boot. Preserve that file and completed artifact directories when debugging
restarts; do not delete them as cache.

## Disk-full triage and safe reclaim

Measure before deleting anything:

```sh
ssh gad 'df -h / /mnt/gad-extreme-ro'
ssh gad 'sudo -n du -xhd1 /home/gad | sort -h | tail -20'
ssh gad 'sudo -n du -xhd1 /home/gad/github/workspaces 2>/dev/null | sort -h | tail -20'
ssh gad 'sudo -n docker system df'
ssh gad 'sudo -n journalctl --disk-usage'
```

On 2026-12-20, root was 914 GiB with 864 GiB used and 32 GiB free (97%). The
ranked consumers were:

| path | size | disposition |
|---|---:|---|
| `/home/gad/github/workspaces` | 462 GiB | preserve; contains active/WIP worktrees and build evidence |
| `/home/gad/awai-desktop-e0b6e768` | 221 GiB | preserve; Android desktop source/build workspace |
| `/root/github` | 51 GiB | preserve; review individually before any cleanup |
| `/home/gad/ComfyUI-034` | 8.2 GiB | preserve; application and output evidence |
| `/home/gad/models` | 6.5 GiB | preserve; generation weights and symlinks |
| `/root/.cache/pip` | 3.2 GiB | safe download cache; removable |
| Docker unused image/build cache | 6.5 GiB reclaimable | safe only for images/build cache not used by running containers |
| systemd journal archive | 1.2 GiB | rotate/vacuum to a bounded size; preserve current logs |

Safe reclaim performed on 2026-12-20:

```sh
ssh gad 'sudo -n rm -rf -- /root/.cache/pip'
ssh gad 'sudo -n docker image prune -af --filter until=24h'
ssh gad 'sudo -n docker builder prune -af --filter until=24h'
ssh gad 'sudo -n journalctl --vacuum-size=256M'
```

This recovered root free space from 32 GiB to 38 GiB. That is the safe ceiling
without owner-approved deletion: reaching 80–100 GiB free requires choosing
which WIP/build trees under `/home/gad/github/workspaces` or
`/home/gad/awai-desktop-e0b6e768` are no longer needed. Do not delete them based
only on size, age, or a merged PR; inventory ownership and evidence first.

Never delete `/home/gad/models`, `/mnt/gad-extreme-ro/murakumo-models`,
`/home/gad/.murakumo/generation`, active worktrees, checkpoints required by a
generation, or unrelated user data. Docker prune must not remove images used by
the running `itonami`/`rci` containers.

## Rollback of the generation API script

The live script is `/home/gad/.murakumo/bin/hunyuan3d-generation-api`; the
current deployed copy and the repository source may differ. Record the current
sha256 and keep a timestamped copy before replacing it:

```sh
ssh gad 'sha256sum /home/gad/.murakumo/bin/hunyuan3d-generation-api'
ssh gad 'cp -p /home/gad/.murakumo/bin/hunyuan3d-generation-api \
  /home/gad/.murakumo/bin/hunyuan3d-generation-api.rollback-$(date -u +%Y%m%dT%H%M%SZ)'
```

To roll back, restore the chosen timestamped copy and restart only the API,
then recheck `/healthz` and the job list:

```sh
ssh gad 'sudo -n install -m 755 /home/gad/.murakumo/bin/hunyuan3d-generation-api.rollback-<timestamp> \
  /home/gad/.murakumo/bin/hunyuan3d-generation-api'
ssh gad 'sudo -n systemctl restart murakumo-generation'
python3 scripts/generation_ops_probe.py
```

Never roll back by copying a token, environment file, or generated artifact into
git. If the rollback changes behavior, record the old/new hashes and the probe
result in the issue.

## Public readiness and escalation

`gad` local health is not the same as public readiness. On 2026-12-20:

- local `http://127.0.0.1:8081/healthz`: `status=ok`, `capabilities` include
  `image` and `video`, `imageModels` include `animagine-xl-4.0` and
  `ltxv-2b-0.9.6-distilled-04-25`;
- public `https://oppai.fans/api/health`: 200, `douga.configured=true` after the
  AWAI-4539 token put, and `image.faceCeremony=false`;
- public `https://oppai.fans/api/image-models`: 200 with both catalog entries at
  `ready=0`, `replicas=0`, `nodes=[]`;
- public generation job polling is no longer blocked by the missing Worker
  token, but public image readiness is still not established while both catalog
  models report `ready=0`.

The Worker token dependency is resolved, but public readiness remains incomplete.
Do not claim public generation ready or redeploy the Worker from this runbook.
Escalate the remaining readiness mismatch to the AWAI-4539 owner and keep
`require-public-generation` red until every public catalog model has positive
`ready` and non-empty `nodes`.

Escalate immediately when:

- either unit is not active/enabled after a restart;
- `8188` or `8081` is not listening;
- `/healthz` is non-200 or `status != ok`;
- the live checkpoint/CLIP list loses an expected model;
- `/mnt/gad-extreme-ro` is missing or has less headroom than required for a
  generation;
- the API job list cannot be read after a restart;
- public `oppai.fans` reports `douga.configured=false` or `ready=0`; record the
  exact model rows and do not convert this into a local-service failure.

Record exact commands, UTC timestamps, PID/restart counts, JSON health output,
and disk figures. Never record token values or full environment files.
