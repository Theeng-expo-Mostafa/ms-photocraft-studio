# Curated Offline Photoshop Actions (`.atn`)

Local `.atn` action packs stored flat inside `studio-brain/actions/` (Windows portable: `E:\Programs\PhotoCraft-Mobde3\studio-brain\actions\`) for audited playback via PhotoCraft's `actions.load` / `actions.play` engine commands and the `photocraft-mcp` `run_action` tool.

Total payload: **838,476 bytes** across **16 pinned files** (under the `900,000` byte ceiling), recorded in [`MANIFEST.json`](MANIFEST.json) (`version: 1`) with exact upstream commits, SHA-256 digests, license notices in [`licenses/`](licenses/), and offline descriptor compatibility statuses.

| File | Bytes | Repo | License | Notice | Status |
|---|---:|---|---|---|---|
| `AlphaUtilityAdditions.atn` | 3,728 | `uclagamelab/AlphaUtilityAdditions` | BSD-2-Clause | `licenses/uclagamelab.txt` | `verified-load` |
| `BannerActions.atn` | 1,951 | `overbyte/photoshop-gif-creator-script` | MIT | `licenses/overbyte.txt` | `unsupported` |
| `Bjango-Actions.atn` | 29,960 | `bjango/Bjango-Actions` | BSD-3-Clause | `licenses/bjango.txt` | `unsupported` |
| `Bjango-Adjustment-Actions.atn` | 2,753 | `bjango/Bjango-Actions` | BSD-3-Clause | `licenses/bjango.txt` | `verified-load` |
| `Bjango-Scale-Actions.atn` | 17,573 | `bjango/Bjango-Actions` | BSD-3-Clause | `licenses/bjango.txt` | `unsupported` |
| `Dimension-v01.atn` | 7,469 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `verified-load` |
| `Firefly-Actions.atn` | 48,944 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `unsupported` |
| `Frequency-Separation.atn` | 5,022 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `verified-load` |
| `Generative-Upscale-Bypass-4096px-Limit.atn` | 324,395 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `unsupported` |
| `Generative-Upscale-Bypass-4K-Limit-Topaz.atn` | 362,631 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `unsupported` |
| `Harmonize-Enhancement.atn` | 12,548 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `unsupported` |
| `Photo-v01.atn` | 4,366 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `verified-load` |
| `Quick-Object-Extraction.atn` | 3,688 | `sbaril/Photoshop-Scripts` | MIT | `licenses/sbaril.txt` | `verified-load` |
| `Save-layers-for-web.atn` | 3,797 | `BKWLD/photoshop-actions` | MIT | `licenses/BKWLD.txt` | `verified-load` |
| `Trimmer.atn` | 8,711 | `damsmcfly/photoshop-cleaner-trimmer` | Unlicense | `licenses/damsmcfly.txt` | `unsupported` |
| `test.atn` | 940 | `mrijk/atntools` | MIT | `licenses/mrijk.txt` | `fixture` |

## Safety and Compatibility Notes

- Every file is a verified binary Photoshop Action v16 archive (big-endian uint32 header `0x00000010`) matching the exact byte size and SHA-256 hash recorded in `MANIFEST.json`.
- Spaces in upstream filenames are normalized to hyphens in the flattened directory; no case-insensitive filename collisions exist.
- `test.atn` is marked `fixture` and must never be auto-played.
- Entries marked `unsupported` contain external script automation (`AdobeScriptAutomation Scripts`), proprietary cloud-AI / plugin descriptors (`syntheticFill`, `generativeUpscale`, `syntheticGenHarmonize`, Topaz), or external save/export steps (`SaveForWeb`/`Export`). They are retained for provenance and audited listing only and must be refused by managed playback guards.
- Entries marked `verified-load` passed offline ATN v16 structural and descriptor safety audits; live Windows PhotoCraft runtime playback verification remains part of Phase 4 release qualification.
- Full upstream license texts are stored in `studio-brain/actions/licenses/<owner>.txt`. Bjango's license (`Help/License.md`) includes attribution, disclaimer, and non-endorsement clauses.
- `run_action` defaults to `replace: false` and must verify `MANIFEST.json` digest and status before loading or playing any managed entry.
