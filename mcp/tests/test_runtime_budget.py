"""Runtime memory budget and process-tree RSS verification tests (T038, NFR02)."""

from __future__ import annotations

import json
import os
import resource
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
BRAIN_DIR = REPO_ROOT / "studio-brain"
SCRIPTS_DIR = REPO_ROOT / "scripts"
FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"

for p in (str(MCP_DIR), str(BRAIN_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import design_qa  # noqa: E402
import hybrid_memory  # noqa: E402
import qa_io  # noqa: E402

PEAK_RSS_CEILING_BYTES = 1_200_000_000  # 1.2 GB strict ceiling
SAMPLE_INTERVAL_S = 0.05


def _read_proc_rss_bytes(pid: int) -> int | None:
    """Read VmRSS in bytes from Linux /proc/<pid>/status."""
    status_path = Path(f"/proc/{pid}/status")
    if not status_path.is_file():
        return None
    try:
        for line in status_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("VmRSS:"):
                parts = line.split()
                if len(parts) >= 2 and parts[1].isdigit():
                    return int(parts[1]) * 1024
    except OSError:
        return None
    return None


def _collect_descendant_pids(root_pid: int) -> list[int]:
    """Build one parent map per sample, including kernels without task/*/children."""
    children: dict[int, list[int]] = {}
    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit():
            continue
        try:
            for line in (proc / "status").read_text(errors="replace").splitlines():
                if line.startswith("PPid:"):
                    children.setdefault(int(line.split()[1]), []).append(int(proc.name))
                    break
        except (OSError, ValueError, IndexError):
            continue  # Child exited during enumeration.
    seen = []
    queue = [root_pid]
    while queue:
        pid = queue.pop()
        if pid not in seen:
            seen.append(pid)
            queue.extend(children.get(pid, []))
    return seen


def sample_process_tree_rss_bytes(root_pid: int) -> int | None:
    """Measure combined RSS bytes for root_pid + all descendant processes."""
    if sys.platform.startswith("linux") and Path("/proc").is_dir():
        total = 0
        got_any = False
        for pid in _collect_descendant_pids(root_pid):
            rss = _read_proc_rss_bytes(pid)
            if rss is not None:
                total += rss
                got_any = True
        return total if got_any else None

    # Fallback on non-Linux POSIX via resource.getrusage (self + waited children)
    try:
        self_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        child_rss = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        multiplier = 1 if sys.platform == "darwin" else 1024
        return (self_rss + child_rss) * multiplier
    except Exception:
        return None


class _ProcessTreeSampler:
    def __init__(self, root_pid: int, interval_s: float = SAMPLE_INTERVAL_S) -> None:
        self.root_pid = root_pid
        self.interval_s = interval_s
        self.samples: list[int] = []
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=2.0)

    def _run(self) -> None:
        while not self._stop.is_set():
            val = sample_process_tree_rss_bytes(self.root_pid)
            if val is not None:
                self.samples.append(val)
            self._stop.wait(self.interval_s)

    @property
    def peak_bytes(self) -> int:
        return max(self.samples) if self.samples else 0


class TestRuntimeBudget(unittest.TestCase):
    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux process tree")
    def test_sampler_includes_running_child(self):
        with subprocess.Popen(
            [sys.executable, "-c", "import sys; data=bytearray(8*1024**2); print(1,flush=True); sys.stdin.readline()"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        ) as child:
            try:
                self.assertEqual(child.stdout.readline().strip(), b"1")
                self.assertIn(child.pid, _collect_descendant_pids(os.getpid()))
                self.assertGreaterEqual(sample_process_tree_rss_bytes(os.getpid()),
                                        _read_proc_rss_bytes(os.getpid()) + 8 * 1024**2)
            finally:
                child.stdin.close()
                child.wait(timeout=5)

    def test_combined_process_tree_rss_under_1_2_gb_during_worst_case_workload(self) -> None:
        # Verify OS counters are available (fail explicitly if unavailable per T038)
        initial = sample_process_tree_rss_bytes(os.getpid())
        self.assertIsNotNone(initial, "OS RSS counters unavailable on this host")
        self.assertGreater(initial, 0)

        sampler = _ProcessTreeSampler(os.getpid(), interval_s=SAMPLE_INTERVAL_S)
        sampler.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = Path(tmp)

                # 1. Hybrid Memory indexing + queries
                eng = hybrid_memory.HybridMemoryEngine(
                    db_path=tmp_path / "memory.sqlite",
                    models_dir=tmp_path / "empty_models",
                )
                for i in range(64):
                    eng.upsert(
                        kind="skill",
                        title=f"technique_{i}",
                        content=f"Editorial layout and Arabic RTL typography technique #{i}",
                        tags=["editorial-layout", "arabic", f"tag_{i}"],
                        key_slug=f"skill:bench_{i}",
                        metadata={"project": "bench-proj", "generation": 1},
                    )
                for i in range(10):
                    res = eng.search("editorial layout arabic", top_k=5, project_slug="bench-proj")
                    self.assertTrue(res["ok"])

                # 2. Design QA geometry + instructions
                instr = design_qa.studio_get_instructions({"brand_profile": "default_dark", "zone": "ig_4_5"})
                self.assertTrue(instr["ok"])

                # 3. Crash-safe checkpoint staging + publish
                adapter = qa_io.FileSnapshotAdapter(
                    projects_dir=tmp_path / "projects",
                    write_copy_fn=lambda dest: dest.write_bytes(b"PCRAFT_SNAPSHOT_" + b"0" * 65536),
                )
                receipt = adapter.save_snapshot(
                    request_id="rss-chk-1",
                    project_slug="bench-proj",
                    name="pre_qa",
                    revision="rev-1",
                    layer_fingerprint="fp-1",
                )
                self.assertTrue(Path(receipt.path).is_file())

                # 4. Brand consistency CLI child process
                brand_proc = subprocess.run(
                    [
                        sys.executable,
                        str(SCRIPTS_DIR / "validate_brand_consistency.py"),
                        "--input",
                        str((FIXTURES_DIR / "brand-clean.json").relative_to(REPO_ROOT)),
                        "--json",
                    ],
                    cwd=str(REPO_ROOT),
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(brand_proc.returncode, 0, brand_proc.stderr)

                # 5. Cold-start MCP server child process (initialize + tools/list)
                mcp_req = "\n".join([
                    json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}}),
                    json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
                ]) + "\n"
                mcp_proc = subprocess.run(
                    [sys.executable, str(MCP_DIR / "server.py")],
                    input=mcp_req,
                    capture_output=True,
                    text=True,
                    env={**os.environ, "PHOTOCRAFT_ROOT": str(REPO_ROOT), "PHOTOCRAFT_MODE": "headless"},
                    timeout=15,
                    check=False,
                )
                self.assertEqual(mcp_proc.returncode, 0, mcp_proc.stderr)
                time.sleep(0.12)
        finally:
            sampler.stop()

        print(f"Sampled process tree peak: {sampler.peak_bytes} bytes")
        self.assertGreaterEqual(len(sampler.samples), 2, "Expected at least 2 RSS samples during workload")
        self.assertLess(
            sampler.peak_bytes,
            PEAK_RSS_CEILING_BYTES,
            f"Combined Peak RSS {sampler.peak_bytes} bytes exceeded 1.2 GB ceiling",
        )
        # Verify zero heavy ML frameworks loaded
        for banned in ("torch", "tensorflow", "jax"):
            self.assertNotIn(banned, sys.modules)


if __name__ == "__main__":
    unittest.main()
