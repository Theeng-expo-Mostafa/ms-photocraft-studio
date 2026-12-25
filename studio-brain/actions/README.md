# Bundled Open-Source Photoshop Actions (`.atn`)

Local `.atn` action packs stored inside `E:\Programs\PhotoCraft-Mobde3\studio-brain\actions\` for playback via PhotoCraft-Mobde3's `actions.load` / `actions.play` engine commands and the `photocraft-mcp` `run_action` tool.

Total size: **29,036 bytes** (~28.4 KiB, well under 1 MB). All four files are verified binary Photoshop Action v16 archives (big-endian uint32 header `0x00000010`).

| File | Bytes | Header | Internal Set Name | Actions | SHA-256 | Source | License |
|---|---:|---|---|---:|---|---|---|
| `Frequency-Separation.atn` | 5,022 | `0x00000010` (v16) | `Frequency-Separation` | 3 | `56ea2003be73018b81dfee524e0a5bc3c31b5b110045430793e2dd03406e66a3` | https://raw.githubusercontent.com/sbaril/Photoshop-Scripts/HEAD/Actions/Frequency-Separation.atn | MIT |
| `Quick-Object-Extraction.atn` | 3,688 | `0x00000010` (v16) | `Quick-Object-Extraction` | 3 | `9b47dec313d23b342b668a85ac3d10fef953bc0c7c50d980de3025b6d861c12e` | https://raw.githubusercontent.com/sbaril/Photoshop-Scripts/HEAD/Actions/Quick-Object-Extraction.atn | MIT |
| `Bjango-Adjustment-Actions.atn` | 2,753 | `0x00000010` (v16) | `Bjango Adjustment Actions` | 4 | `b240cd0aa441071fbdba2898f3f6c72f1e1be2117a8c80f673d937ecae65510c` | https://raw.githubusercontent.com/bjango/Bjango-Actions/HEAD/Bjango%20Adjustment%20Actions.atn | BSD |
| `Bjango-Scale-Actions.atn` | 17,573 | `0x00000010` (v16) | `Bjango Scale Actions` | 26 | `f35e6109187fcab10a08d64a5eb58e147678643d4bd3225c43e6d80e00499da5` | https://raw.githubusercontent.com/bjango/Bjango-Actions/HEAD/Bjango%20Scale%20Actions.atn | BSD |

## Usage via MCP (`run_action`)

Use the `run_action` tool instead of passing ambient filesystem paths to `actions.load`. The MCP server reads the `.atn` file from `studio-brain\actions\`, base64-encodes it, and calls `actions.load` with `data`:

1. Load and inspect available actions without playing:
   ```json
   {"atn_file": "Frequency-Separation.atn", "list_only": true}
   ```
2. Load and play a specific action:
   ```json
   {"atn_file": "Bjango-Adjustment-Actions.atn", "action_name": "<action name from list_only>"}
   ```

## Compatibility Notes

- Photoshop steps that PhotoCraft-Mobde3 lacks an equivalent command for are imported as `actions.photoshopStep` entries (reported in `load.unsupported`) and fail at playback with the step's name. Tool selections and steps without document effects are imported switched off.
- Some actions expect an active raster layer, open document, or specific Photoshop feature; always review `load.unsupported`, `load.warnings`, and `failed_step` after running.
- `run_action` defaults to `replace: false` (unlike raw `actions.load`, which defaults to `replace: true`) to avoid accidentally overwriting existing actions in the same set.
