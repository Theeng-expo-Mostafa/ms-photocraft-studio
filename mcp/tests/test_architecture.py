"""Clean Architecture import DAG, forbidden dependency, and fake-port substitution tests (Python)."""

from __future__ import annotations

import ast
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
BRAIN_DIR = REPO_ROOT / "studio-brain"

for p in (str(MCP_DIR), str(BRAIN_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import design_qa  # noqa: E402
import research_policy  # noqa: E402


def _extract_imports(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    imports: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            imports.add(node.module.split(".")[0])
    return imports


class TestPythonCleanArchitecture(unittest.TestCase):
    def test_pure_domain_modules_have_no_outward_or_io_dependencies(self) -> None:
        forbidden_pure = {
            "server",
            "sqlite3",
            "subprocess",
            "socket",
            "requests",
            "urllib",
            "http",
            "qa_io",
            "research_store",
            "hybrid_memory",
            "torch",
            "tensorflow",
            "jax",
        }
        for target in (MCP_DIR / "design_qa.py", BRAIN_DIR / "research_policy.py"):
            imports = _extract_imports(target)
            leaked = imports & forbidden_pure
            self.assertEqual(
                leaked,
                set(),
                f"Pure domain module {target.name} has forbidden outward/IO imports: {sorted(leaked)}",
            )

    def test_qa_io_adapter_depends_inward_only_when_present(self) -> None:
        qa_io_path = MCP_DIR / "qa_io.py"
        if not qa_io_path.is_file():
            return
        imports = _extract_imports(qa_io_path)
        forbidden = {"server", "sqlite3", "requests", "torch", "tensorflow", "jax"}
        self.assertEqual(imports & forbidden, set(), f"mcp/qa_io.py has forbidden imports: {imports & forbidden}")

    def test_python_module_import_graph_is_acyclic_dag(self) -> None:
        managed: dict[str, Path] = {
            "design_qa": MCP_DIR / "design_qa.py",
            "qa_io": MCP_DIR / "qa_io.py",
            "server": MCP_DIR / "server.py",
            "research_policy": BRAIN_DIR / "research_policy.py",
            "research_store": BRAIN_DIR / "research_store.py",
            "hybrid_memory": BRAIN_DIR / "hybrid_memory.py",
        }
        present = {name: path for name, path in managed.items() if path.is_file()}
        graph: dict[str, set[str]] = {}
        for name, path in present.items():
            graph[name] = _extract_imports(path) & set(present.keys())

        # Topological cycle check via DFS
        visiting: set[str] = set()
        visited: set[str] = set()

        def dfs(node: str, trail: list[str]) -> None:
            if node in visited:
                return
            if node in visiting:
                self.fail(f"Import cycle detected: {' -> '.join(trail + [node])}")
            visiting.add(node)
            for dep in sorted(graph.get(node, ())):
                dfs(dep, trail + [node])
            visiting.remove(node)
            visited.add(node)

        for mod in sorted(present.keys()):
            dfs(mod, [])

    def test_pure_policies_work_with_in_memory_dtos_without_disk_or_network(self) -> None:
        box, avoid = design_qa.compute_safe_region("yt_16_9", 1280, 720)
        self.assertEqual(box.width, 1050)
        self.assertEqual(len(avoid), 1)
        self.assertTrue(design_qa.has_arabic("عنوان عربي 2026"))

        action = research_policy.decide_replay_action(
            existing={"request_id": "req-1", "input_digest": "abc", "generation": 2},
            incoming_request_id="req-1",
            incoming_digest="abc",
            incoming_generation=2,
        )
        self.assertEqual(action, "skip_identical")


if __name__ == "__main__":
    unittest.main()
