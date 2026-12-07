"""The node agent's signed output CID is the Yataverse block CID (AWAI-425, AWAI-297).

Reads the native start-step results recorded in docs/cell-run.md and checks them
against an independent CIDv1 / raw (0x55) / sha2-256 / base32-lower encoder, the
same layout as Yataverse `cidFor(bytes, 0x55)`. Standard library only; this does
not build Amu, start a container, or contact yataverse.com.
"""

import base64
import hashlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CELL_RUN_DOC = (ROOT / "docs/cell-run.md").read_text()
CELL_RUN = (ROOT / "kotoba/fleet_cell_run.kotoba").read_text()
STATE_DOC = (ROOT / "docs/cell-state-yataverse.md").read_text()

HONEST = b"itonami cell: hello from a loaderless static image\n"
IMPOSTOR = b"itonami cell: an impostor\n"


def raw_cid(data: bytes) -> str:
    multihash = bytes([0x12, 0x20]) + hashlib.sha256(data).digest()
    encoded = base64.b32encode(bytes([0x01, 0x55]) + multihash).decode()
    return "b" + encoded.lower().rstrip("=")


def may_send(data: bytes, receipt_output: str) -> bool:
    """Put rule 1: send only bytes whose own CID is the receipt's output."""
    return raw_cid(data) == receipt_output


def recorded(name: str) -> str:
    match = re.search(rf"^{re.escape(name)}: ok 0 (b[a-z2-7]+)$", CELL_RUN_DOC, re.M)
    if not match:
        raise AssertionError(f"missing recorded native result: {name}")
    return match.group(1)


class CellOutputYataverseCid(unittest.TestCase):
    def test_agent_hashes_stdout_as_a_raw_block(self):
        # step 5: output CID = digest-cid of sha256(stdout) under codec 85 (raw)
        self.assertIn('(digest-cid (string-concat "sha256:" (sha256-hex output)) 85)', CELL_RUN)

    def test_cell_texts_are_the_documented_ones(self):
        self.assertIn(HONEST.decode().rstrip("\n"), CELL_RUN_DOC)
        self.assertIn(IMPOSTOR.decode().rstrip("\n"), CELL_RUN_DOC)

    def test_native_output_cids_equal_yataverse_raw_cids(self):
        # start-honest ran the checked image; start-control ran the impostor.
        self.assertEqual(recorded("start-honest"), raw_cid(HONEST))
        self.assertEqual(recorded("start-control"), raw_cid(IMPOSTOR))

    def test_changed_byte_changes_the_cid(self):
        changed = bytearray(HONEST)
        changed[0] ^= 1
        self.assertNotEqual(raw_cid(bytes(changed)), recorded("start-honest"))
        self.assertNotEqual(recorded("start-honest"), recorded("start-control"))

    def test_pre_send_check_refuses_other_bytes(self):
        output = recorded("start-honest")
        self.assertTrue(may_send(HONEST, output))
        self.assertFalse(may_send(IMPOSTOR, output))
        self.assertFalse(may_send(HONEST[:-1], output))
        self.assertFalse(may_send(HONEST + b"\n", output))

    def test_doc_keeps_put_rules_and_public_boundary(self):
        text = " ".join(STATE_DOC.split())
        self.assertNotIn("stores nothing", text)
        for rule in (
            "On a mismatch, send nothing.",
            "do not report success.",
            "Record that the sent block may remain on the public plane",
            "Only state meant to be public may go to public IPFS",
            "Private state is out of scope for this path, even when encrypted.",
            "external writes on this path use synthetic data only.",
        ):
            self.assertIn(rule, text)

    def test_shape_is_a_yataverse_raw_block_cid(self):
        cid = raw_cid(HONEST)
        self.assertTrue(cid.startswith("bafkrei"))
        self.assertRegex(cid, r"^b[a-z2-7]{20,120}$")


if __name__ == "__main__":
    unittest.main()
