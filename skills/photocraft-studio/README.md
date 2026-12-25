# PhotoCraft Studio Skill

Scoped Antigravity skill for controlling portable **PhotoCraft-Mobde3 `0.24.6`** on `E:\Programs\PhotoCraft-Mobde3\` via the local `photocraft-mcp` server.

## Quick Start
1. Launch the editor with control port enabled:
   `E:\Programs\PhotoCraft-Mobde3\launch-photocraft-mcp.bat`
2. Optional connection check:
   `E:\Programs\PhotoCraft-Mobde3\mobde3\runtime\python.exe E:\Programs\PhotoCraft-Mobde3\skills\photocraft-studio\scripts\check_connection.py`
3. Use `photocraft-mcp` tools (`get_state`, `add_styled_text_layer`, `get_preview`, `run_recipe`, etc.).

## Files
- `SKILL.md` — concise authoritative contract (< 15 KB, English-only)
- `references/commands-reference.md` — verified PhotoCraft `0.24.6` schemas
- `recipes/README.md` — recipe conventions and storage path
- `scripts/check_connection.py` — read-only TCP/auth probe
- `agents/studio-operator.yaml` — operator role definition
- `legacy/README.md` — placeholder for superseded templates
