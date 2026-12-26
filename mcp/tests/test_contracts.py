"""Contract compatibility tests for all 22 baseline MCP tools and standardized failure envelopes."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
BRAIN_DIR = REPO_ROOT / "studio-brain"
FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"

for p in (str(MCP_DIR), str(BRAIN_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import server  # noqa: E402


class TestLegacyMcpContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.fixture = json.loads((FIXTURES_DIR / "legacy_tools.json").read_text(encoding="utf-8"))
        cls.runtime_fixture = json.loads((FIXTURES_DIR / "runtime.json").read_text(encoding="utf-8"))
        cls.tools_by_name = {t["name"]: t for t in server.TOOLS}

    def test_all_22_baseline_tools_present_with_handlers(self) -> None:
        self.assertEqual(self.fixture["baseline_count"], 22)
        for name in self.fixture["tool_names"]:
            self.assertIn(name, self.tools_by_name, f"Missing baseline tool schema: {name}")
            self.assertIn(name, server.HANDLERS, f"Missing baseline tool handler: {name}")

    def test_baseline_schemas_required_and_defaults_preserved(self) -> None:
        for expected in self.fixture["tools"]:
            name = expected["name"]
            actual = self.tools_by_name[name]
            actual_schema = actual.get("inputSchema", {})
            actual_props = actual_schema.get("properties", {})
            actual_required = list(actual_schema.get("required", []))

            self.assertEqual(
                actual_required,
                expected["required"],
                f"Required fields changed for baseline tool '{name}'",
            )
            for prop in expected["properties"]:
                self.assertIn(prop, actual_props, f"Baseline property '{prop}' removed from '{name}'")
            for prop, default_val in expected["defaults"].items():
                self.assertEqual(
                    actual_props[prop].get("default"),
                    default_val,
                    f"Default changed for '{name}.{prop}'",
                )

    def test_runtime_probe_fixture_records_explicit_capabilities(self) -> None:
        self.assertEqual(self.runtime_fixture["version"], 1)
        self.assertIn("safe_zones", self.runtime_fixture)
        self.assertEqual(
            set(self.runtime_fixture["safe_zones"]),
            {"ig_3_4", "ig_4_5", "reel_9_16", "yt_16_9"},
        )
        self.assertIn("absent_capabilities", self.runtime_fixture)
        self.assertIsInstance(self.runtime_fixture["absent_capabilities"], list)
        self.assertGreaterEqual(len(self.runtime_fixture["absent_capabilities"]), 1)

    def test_exact_27_unique_schema_handler_pairs(self) -> None:
        schema_names = [t["name"] for t in server.TOOLS]
        self.assertEqual(len(schema_names), 27)
        self.assertEqual(len(set(schema_names)), 27)
        self.assertEqual(set(schema_names), set(server.HANDLERS.keys()))

    def test_standardized_failure_envelope_and_protocol_errors_across_all_27_tools(self) -> None:
        captured: list[dict] = []
        orig_send = server.send_json
        orig_handlers = dict(server.HANDLERS)
        try:
            server.send_json = lambda obj: captured.append(obj)  # type: ignore[assignment]

            # 1. Unknown tool preserves JSON-RPC -32601
            captured.clear()
            server.handle_message(
                {"jsonrpc": "2.0", "id": 100, "method": "tools/call", "params": {"name": "nonexistent_tool", "arguments": {}}}
            )
            self.assertEqual(captured[0]["error"]["code"], -32601)

            # 2. Forced exception and explicit ok:false across all 27 tools
            for idx, name in enumerate(sorted(orig_handlers.keys())):
                # 2a. Forced exception with sensitive path
                def _boom(_args, _n=name):
                    raise RuntimeError(f"Simulated failure in /home/secret/private/{_n}.txt\nTraceback line")

                server.HANDLERS[name] = _boom
                captured.clear()
                server.handle_message(
                    {"jsonrpc": "2.0", "id": 200 + idx, "method": "tools/call", "params": {"name": name, "arguments": {}}}
                )
                res = captured[0]["result"]
                self.assertTrue(res["isError"], f"Expected isError=True for exception in {name}")
                body = json.loads(res["content"][0]["text"])
                self.assertIs(body["ok"], False)
                self.assertIn(body["code"], server._KNOWN_ERROR_CODES)
                self.assertNotIn("/home/secret", body["message"])
                self.assertNotIn("\n", body["message"])
                self.assertEqual(body["error"], body["message"])
                self.assertIn("suggested_next_tool", body)
                if body["suggested_next_tool"] is not None:
                    self.assertIn(body["suggested_next_tool"], orig_handlers)

                # 2b. Explicit ok:false domain failure
                def _domain_fail(_args, _n=name):
                    return {"ok": False, "code": "NO_DOCUMENT", "message": "Open a document first", "suggested_next_tool": "open_file"}

                server.HANDLERS[name] = _domain_fail
                captured.clear()
                server.handle_message(
                    {"jsonrpc": "2.0", "id": 300 + idx, "method": "tools/call", "params": {"name": name, "arguments": {}}}
                )
                res2 = captured[0]["result"]
                self.assertTrue(res2["isError"], f"Expected isError=True for ok:false in {name}")
                body2 = json.loads(res2["content"][0]["text"])
                self.assertIs(body2["ok"], False)
                self.assertEqual(body2["code"], "NO_DOCUMENT")
                self.assertEqual(body2["suggested_next_tool"], "open_file")
                self.assertEqual(body2["error"], body2["message"])
        finally:
            server.send_json = orig_send
            server.HANDLERS.clear()
            server.HANDLERS.update(orig_handlers)

    def test_server_manifest_v1_loader_and_managed_action_guards(self) -> None:
        import base64
        import tempfile

        # Valid live manifest v1 loads cleanly
        manifest = server.load_actions_manifest_v1()
        self.assertEqual(manifest["version"], 1)
        self.assertEqual(manifest["total_bytes"], 838476)

        # Forward-compatible unknown field round-trip & incompatible version refusal
        with tempfile.TemporaryDirectory() as tmp:
            m_ok = Path(tmp) / "m_ok.json"
            patched = dict(manifest)
            patched["future_extension"] = {"nested_flag": True}
            m_ok.write_text(json.dumps(patched), encoding="utf-8")
            loaded = server.load_actions_manifest_v1(m_ok)
            self.assertEqual(loaded["future_extension"], {"nested_flag": True})

            m_bad = Path(tmp) / "m_bad.json"
            bad = dict(manifest)
            bad["version"] = 2
            m_bad.write_text(json.dumps(bad), encoding="utf-8")
            with self.assertRaises(ValueError):
                server.load_actions_manifest_v1(m_bad)

        # Managed fixture (test.atn) and unsupported action blocked via direct & generic dispatch
        test_atn = server.ACTIONS_DIR / "test.atn"
        res_direct = server.tool_run_action({"atn_file": "test.atn", "list_only": True})
        self.assertIs(res_direct["ok"], False)
        self.assertEqual(res_direct["code"], "UNSUPPORTED")

        res_generic_load = server.tool_photocraft_call(
            {"method": "actions.load", "params": {"data": base64.b64encode(test_atn.read_bytes()).decode("ascii")}}
        )
        self.assertIs(res_generic_load["ok"], False)
        self.assertEqual(res_generic_load["code"], "UNSUPPORTED")

        res_generic_play = server.tool_photocraft_call(
            {"method": "actions.play", "params": {"action": "FS", "set": "Firefly-Actions"}}
        )
        self.assertIs(res_generic_play["ok"], False)
        self.assertEqual(res_generic_play["code"], "UNSUPPORTED")

        # Tampered managed bytes denied
        tampered = server._guard_managed_action_bytes(raw_bytes=b"tampered", atn_path=server.ACTIONS_DIR / "Frequency-Separation.atn")
        self.assertIsNotNone(tampered)
        self.assertEqual(tampered["code"], "DENIED")


if __name__ == "__main__":
    unittest.main()
