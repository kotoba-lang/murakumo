import contextlib
import io
import json
import unittest

from scripts import generation_ops_probe as probe


class GenerationOpsProbeTest(unittest.TestCase):
    def test_dry_run_is_network_free_and_secret_free(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = probe.main(["--dry-run"])
        self.assertEqual(code, 0)
        payload = json.loads(output.getvalue())
        self.assertTrue(payload["dryRun"])
        self.assertTrue(payload["plan"]["gad"]["secretOutput"] is False)
        self.assertNotIn("MURAKUMO_GENERATION_TOKEN=", output.getvalue())

    def test_checks_report_local_continuity_separately_from_public_generation(self):
        local = {
            "comfyui": {"queueStatus": 200, "objectInfoStatus": 200, "checkpoints": ["m"], "clips": ["c"]},
            "generation": {"healthStatus": 200, "status": "ok", "jobsStatus": 200},
        }
        public = {
            "oppai": {
                "healthStatus": 200,
                "ok": True,
                "dougaConfigured": False,
                "imageModelsStatus": 200,
                "models": [{"id": "m", "ready": 0, "nodes": 0}],
            },
            "shinshi": {"healthStatus": 200, "ok": True},
        }
        checks = probe._checks(local, public, require_public_generation=False)
        self.assertTrue(all(item["ok"] for item in checks))
        strict = probe._checks(local, public, require_public_generation=True)
        self.assertFalse(strict[-1]["ok"])
        self.assertEqual(strict[-1]["name"], "public_oppai_generation_ready")


if __name__ == "__main__":
    unittest.main()
