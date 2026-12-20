#!/usr/bin/env python3
"""Secret-free continuity probe for gad ComfyUI, murakumo-generation and public endpoints.

Run from a workstation with SSH access to gad:

    python3 scripts/generation_ops_probe.py

Or directly on gad:

    python3 scripts/generation_ops_probe.py --local

The authenticated local job-list request reads the existing environment file
inside the gad process. The token is never printed, returned in JSON, or logged.
Public readiness is reported separately from local service continuity because
oppai.fans Worker generation remains tracked by AWAI-4539.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request
from typing import Any


DEFAULT_ENV_FILE = "/etc/murakumo-generation.env"


def _json_get(url: str, timeout: int = 15, headers: dict[str, str] | None = None) -> tuple[int, Any]:
    request_headers = {"User-Agent": "murakumo-generation-ops-probe/1", **(headers or {})}
    request = urllib.request.Request(url, headers=request_headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8", "replace")
            return response.status, json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            payload = json.loads(raw) if raw.strip() else None
        except json.JSONDecodeError:
            payload = {"raw": raw[:200]}
        return exc.code, payload


def _read_env_file(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        for line in pathlib.Path(path).read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    return values


def _summarize_local(comfy_url: str, generation_url: str, env_file: str) -> dict[str, Any]:
    queue_status, queue = _json_get(comfy_url + "/queue")
    object_status, objects = _json_get(comfy_url + "/object_info", timeout=20)
    health_status, health = _json_get(generation_url + "/healthz")
    token = _read_env_file(env_file).get("MURAKUMO_GENERATION_TOKEN", "")
    job_headers = {"Authorization": f"Bearer {token}"} if token else {}
    jobs_status, jobs = _json_get(generation_url + "/v1/generation/jobs?limit=5", headers=job_headers)

    checkpoints: list[str] = []
    clips: list[str] = []
    if isinstance(objects, dict):
        checkpoint_input = (
            objects.get("CheckpointLoaderSimple", {})
            .get("input", {})
            .get("required", {})
            .get("ckpt_name", [[]])
        )
        if isinstance(checkpoint_input, list) and checkpoint_input:
            checkpoints = [str(item) for item in checkpoint_input[0]]
        clip_input = (
            objects.get("CLIPLoader", {})
            .get("input", {})
            .get("required", {})
            .get("clip_name", [[]])
        )
        if isinstance(clip_input, list) and clip_input:
            clips = [str(item) for item in clip_input[0]]

    job_rows = jobs.get("data", []) if isinstance(jobs, dict) else []
    return {
        "comfyui": {
            "queueStatus": queue_status,
            "running": len(queue.get("queue_running", [])) if isinstance(queue, dict) else None,
            "pending": len(queue.get("queue_pending", [])) if isinstance(queue, dict) else None,
            "objectInfoStatus": object_status,
            "checkpoints": checkpoints,
            "clips": clips,
        },
        "generation": {
            "healthStatus": health_status,
            "status": health.get("status") if isinstance(health, dict) else None,
            "capabilities": health.get("capabilities", []) if isinstance(health, dict) else [],
            "imageModels": health.get("imageModels", []) if isinstance(health, dict) else [],
            "videoModels": health.get("videoModels", []) if isinstance(health, dict) else [],
            "jobsStatus": jobs_status,
            "jobsTotal": jobs.get("total") if isinstance(jobs, dict) else None,
            "jobStatuses": [row.get("status") for row in job_rows if isinstance(row, dict)],
        },
    }


def _local_probe(comfy_url: str, generation_url: str, env_file: str) -> dict[str, Any]:
    return _summarize_local(comfy_url, generation_url, env_file)


def _ssh_probe(host: str, comfy_url: str, generation_url: str, env_file: str) -> dict[str, Any]:
    remote = f"""
import json, pathlib, urllib.error, urllib.request
def get(url, timeout=15, headers=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {{}}), timeout=timeout) as r:
            raw = r.read().decode('utf-8', 'replace')
            return r.status, json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        try: return e.code, json.loads(raw) if raw.strip() else None
        except Exception: return e.code, {{'raw': raw[:200]}}
def env(path):
    out = {{}}
    try:
        for line in pathlib.Path(path).read_text().splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line: continue
            k, v = line.split('=', 1); out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError: pass
    return out
qs, q = get({comfy_url!r} + '/queue')
os_, o = get({comfy_url!r} + '/object_info', 20)
hs, h = get({generation_url!r} + '/healthz')
t = env({env_file!r}).get('MURAKUMO_GENERATION_TOKEN', '')
js, j = get({generation_url!r} + '/v1/generation/jobs?limit=5', 15, {{'Authorization': 'Bearer ' + t}} if t else {{}})
cp = ((o or {{}}).get('CheckpointLoaderSimple', {{}}).get('input', {{}}).get('required', {{}}).get('ckpt_name', [[]]) or [[]])[0]
cl = ((o or {{}}).get('CLIPLoader', {{}}).get('input', {{}}).get('required', {{}}).get('clip_name', [[]]) or [[]])[0]
rows = (j or {{}}).get('data', []) if isinstance(j, dict) else []
print(json.dumps({{'comfyui': {{'queueStatus': qs, 'running': len((q or {{}}).get('queue_running', [])), 'pending': len((q or {{}}).get('queue_pending', [])), 'objectInfoStatus': os_, 'checkpoints': cp, 'clips': cl}}, 'generation': {{'healthStatus': hs, 'status': (h or {{}}).get('status'), 'capabilities': (h or {{}}).get('capabilities', []), 'imageModels': (h or {{}}).get('imageModels', []), 'videoModels': (h or {{}}).get('videoModels', []), 'jobsStatus': js, 'jobsTotal': (j or {{}}).get('total') if isinstance(j, dict) else None, 'jobStatuses': [x.get('status') for x in rows if isinstance(x, dict)]}}}}))
"""
    result = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, "python3", "-"],
        input=remote,
        text=True,
        capture_output=True,
        timeout=45,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout or "ssh probe failed").strip()[:500])
    return json.loads(result.stdout.strip().splitlines()[-1])


def _public_probe(oppai_url: str, shinshi_url: str) -> dict[str, Any]:
    oppai_health_status, oppai_health = _json_get(oppai_url.rstrip("/") + "/api/health")
    oppai_models_status, oppai_models = _json_get(oppai_url.rstrip("/") + "/api/image-models")
    shinshi_status, shinshi_health = _json_get(shinshi_url.rstrip("/") + "/api/health")
    model_rows = oppai_models.get("models", []) if isinstance(oppai_models, dict) else []
    return {
        "oppai": {
            "healthStatus": oppai_health_status,
            "ok": oppai_health.get("ok") if isinstance(oppai_health, dict) else None,
            "dougaConfigured": (
                oppai_health.get("douga", {}).get("configured") if isinstance(oppai_health, dict) else None
            ),
            "faceCeremony": (
                oppai_health.get("image", {}).get("faceCeremony") if isinstance(oppai_health, dict) else None
            ),
            "imageModelsStatus": oppai_models_status,
            "imageModelsSource": oppai_models.get("source") if isinstance(oppai_models, dict) else None,
            "models": [
                {
                    "id": row.get("id"),
                    "ready": row.get("ready"),
                    "nodes": len(row.get("nodes", [])) if isinstance(row.get("nodes"), list) else None,
                }
                for row in model_rows
                if isinstance(row, dict)
            ],
        },
        "shinshi": {
            "healthStatus": shinshi_status,
            "ok": shinshi_health.get("ok") if isinstance(shinshi_health, dict) else None,
            "app": shinshi_health.get("app") if isinstance(shinshi_health, dict) else None,
        },
    }


def _checks(local: dict[str, Any], public: dict[str, Any], require_public_generation: bool) -> list[dict[str, Any]]:
    comfy = local["comfyui"]
    generation = local["generation"]
    checks = [
        {
            "name": "gad_comfyui_listener",
            "ok": comfy["queueStatus"] == 200 and comfy["objectInfoStatus"] == 200,
        },
        {
            "name": "gad_comfyui_models",
            "ok": bool(comfy["checkpoints"]) and bool(comfy["clips"]),
        },
        {
            "name": "gad_generation_healthz",
            "ok": generation["healthStatus"] == 200 and generation["status"] == "ok",
        },
        {
            "name": "gad_generation_jobs",
            "ok": generation["jobsStatus"] == 200,
        },
        {
            "name": "public_oppai_health",
            "ok": public["oppai"]["healthStatus"] == 200 and public["oppai"]["ok"] is True,
        },
        {
            "name": "public_oppai_image_models",
            "ok": public["oppai"]["imageModelsStatus"] == 200,
        },
        {
            "name": "public_shinshi_health",
            "ok": public["shinshi"]["healthStatus"] == 200 and public["shinshi"]["ok"] is True,
        },
    ]
    public_ready = bool(public["oppai"]["dougaConfigured"]) and bool(public["oppai"]["models"]) and all(
        row.get("ready", 0) > 0 for row in public["oppai"]["models"]
    )
    if require_public_generation:
        checks.append({"name": "public_oppai_generation_ready", "ok": public_ready})
    return checks


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="gad", help="SSH host for local service probes")
    parser.add_argument("--local", action="store_true", help="probe loopback services on this host")
    parser.add_argument("--comfy-url", default="http://127.0.0.1:8188")
    parser.add_argument("--generation-url", default="http://127.0.0.1:8081")
    parser.add_argument("--env-file", default=DEFAULT_ENV_FILE)
    parser.add_argument("--oppai-url", default="https://oppai.fans")
    parser.add_argument("--shinshi-url", default="https://shinshi.club")
    parser.add_argument("--dry-run", action="store_true", help="print the probe plan without network or SSH calls")
    parser.add_argument(
        "--require-public-generation",
        action="store_true",
        help="fail if oppai.fans generation or any public image model is not ready",
    )
    args = parser.parse_args(argv)

    plan = {
        "mode": "local" if args.local else "ssh",
        "host": args.host,
        "gad": {
            "comfyQueue": args.comfy_url + "/queue",
            "comfyObjectInfo": args.comfy_url + "/object_info",
            "generationHealth": args.generation_url + "/healthz",
            "generationJobs": args.generation_url + "/v1/generation/jobs?limit=5",
            "authenticatedJobs": True,
            "secretOutput": False,
        },
        "public": {
            "oppaiHealth": args.oppai_url.rstrip("/") + "/api/health",
            "oppaiImageModels": args.oppai_url.rstrip("/") + "/api/image-models",
            "shinshiHealth": args.shinshi_url.rstrip("/") + "/api/health",
        },
        "requirePublicGeneration": args.require_public_generation,
    }
    if args.dry_run:
        print(json.dumps({"dryRun": True, "observedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "plan": plan}, indent=2))
        return 0

    try:
        local = (
            _local_probe(args.comfy_url, args.generation_url, args.env_file)
            if args.local
            else _ssh_probe(args.host, args.comfy_url, args.generation_url, args.env_file)
        )
        public = _public_probe(args.oppai_url, args.shinshi_url)
        checks = _checks(local, public, args.require_public_generation)
        ok = all(check["ok"] for check in checks)
        dependencies = []
        if not public["oppai"]["dougaConfigured"]:
            dependencies.append({
                "issue": "AWAI-4539",
                "state": "pending",
                "detail": "oppai.fans Worker generation token is not configured; public douga.configured=false",
            })
        if any((row.get("ready") or 0) == 0 for row in public["oppai"]["models"]):
            dependencies.append({
                "issue": "AWAI-4539",
                "state": "pending",
                "detail": "public image-models reports ready=0 for at least one catalog model while local gad health is ok",
            })
        print(json.dumps({
            "ok": ok,
            "observedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            "plan": plan,
            "local": local,
            "public": public,
            "checks": checks,
            "dependencies": dependencies,
        }, indent=2, ensure_ascii=False))
        return 0 if ok else 1
    except Exception as exc:  # keep probe output actionable and secret-free
        print(json.dumps({"ok": False, "observedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "error": str(exc)[:500]}, indent=2))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
