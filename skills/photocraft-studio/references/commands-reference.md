# Commands Reference (Verified on PhotoCraft-Mobde3 0.24.6)

## Protocol Methods (send directly, NOT via `engine.execute`)
Verified live on `PhotoCraft-Mobde3 0.24.6`:
- `auth` — `{"token": "<64-hex>"}` (must be first message per TCP socket)
- `app.open` — `{"path": "<inside read root>"}` (images & `.psd`/`.psb`/`.pcraft`)
- `app.save` — `{"path": "<inside write root>"}` (editable layered `.psd`/`.psb`/`.pcraft`)
- `engine.commands` — returns all 1,065 engine commands with parameter specs
- `engine.execute` — `{"command": "<id>", "params": {...}}`
- `ui.inspect` — `{}` (50 live UI/session/job keys)
- `ui.menu.invoke` — `{"command": "<id>"}`
- `ui.menu.list` / `ui.dialog.open`
- `ui.screenshot` — `{"path": "..."}` or `{}` (returns base64 PNG)
- `ui.set` / `ui.resize` / `ui.focus` / `ui.window.open` / `ui.window.close` / `ui.notice.post`
- `jobs.list` / `jobs.cancel`

Not protocol methods in `0.24.6` (use engine commands via `engine.execute` instead):
- `edit.undo` / `edit.redo` (NOT `document.undo` / `document.redo`)
- `doc.open`, `doc.save`, `app.saveAs`, `app.export`, `command.list`, `jobs.status`, `ping` are absent.

## Core Inspection & Export
- `session.inspect` — `{}`
- `document.inspect` — `{"document": index?}`
- `layer.list` — `{"document": index?, "flat": bool}`
- `file.new` — `{"width", "height", "mode": "rgb", "depth": 8, "background": "#rrggbb"}`
- **Legacy only; not registered in current native build:** `mobde3.export` — `{"path": "<inside write root>.m3rg", "source": "composite", "composite": true, "region": "canvas"}` (writes `b"M3RG"` + u32 width + u32 height + RGBA bytes)
- Disabled in automation mode: `file.export.quickExport`, `file.saveACopy`, `file.export.colorLookupTables` (even with `path` omitted).
- Editable layered save/reopen verified via `app.save` / `app.open` (`.psd` and `.pcraft`, `warnings: []`, round-trip preserves `Type` and `Pixel` layers).

## Font Commands (Actual 0.24.6 Set)
- `type.fonts` — `{"family": str?}`
- `type.replaceAllMissingFonts` — `{}`
- `type.resolveMissingFonts` — `{"map": {"Missing": "Installed"}?}`
- `type.font.favorite` — `{"family": str, "on": bool?}`
- `type.font.library` — `{}`
- Absent in `0.24.6`: `type.fonts.catalog`, `type.fonts.install`.

## Type & Layer Styles
- `type.create` — `{"x": px, "y": px, "text": str, "box": [x,y,w,h]?, "name": str?, "align": "left|center|right|justify", "font": str, "size": pt, "color": "#rrggbb"}`
- `type.edit` — `{"layer": id?, "text": str?, "move": [dx,dy]?, "box": [x,y,w,h]?, "antialias": "none|sharp|crisp|strong|smooth"}`
- `type.setStyle` — `{"layer": id?, "font": str, "weight": 100..900, "size": pt, "color": "#rrggbb", "leading": pt|"auto", "tracking": -1000..10000, "align": str, "direction": "auto|ltr|rtl", "language": "ar|en", "fauxBold": bool, "fauxItalic": bool}`
- `layer.layerStyle.dropShadow` — `{"enabled": bool, "color": "#rrggbb", "opacity": 0..100, "blend": "multiply", "angle": deg, "distance": px, "spread": 0..100, "size": px}`
- `layer.layerStyle.stroke` — `{"size": px, "position": "inside|outside|center", "color": "#rrggbb", "opacity": 0..100}`

## Safe Zone Presets (`add_styled_text_layer`)
- `ig_3_4`: `1080x1440`, margins top `10%`, right `8%`, bottom `12%`, left `8%`.
- `ig_4_5`: `1080x1350`, margins top `10%`, right `8%`, bottom `12%`, left `8%`.
- `reel_9_16`: `1080x1920`, margins top `14%`, right `14%`, bottom `22%`, left `8%`.
- `yt_16_9`: `1280x720` (or `1920x1080` scaled), margins top `9%`, right `10%`, bottom `18%`, left `8%`. Avoid bottom-right YouTube timestamp badge (`x >= 80%`, `y >= 82%`).

## Mobde3 Commands
- **Legacy commands (not available on the current native build; do not dispatch):** `mobde3.export`, `mobde3.addLayer`, `mobde3.selectFromMask`, `mobde3.task.start`, `mobde3.task.poll`, `mobde3.task.cancel`, `mobde3.signOut`, `mobde3.keys.status`.

## Actions Commands (`actions.*`, 31 Commands in 0.24.6)
Note: `actions.load` and `actions.replace` accept base64 `data` so automation clients do not hit ambient filesystem path guards. Prefer the MCP `run_action` tool, which reads from `studio-brain\actions\`, base64-encodes `data`, and defaults `replace: false`.

### Loading, Saving & Library Management
- `actions.load` — `{"path": ".atn"?, "data": base64?, "set": name?, "replace": bool=true, "encoding": "auto"|label="auto"}` → `{set, actions:[names], steps, unsupported:[{action, step, event, name}], functionKeys:[{action, key}], warnings, encoding}`. Unsupported Photoshop steps import as `actions.photoshopStep` (fail on play); no-op steps import switched off.
- `actions.replace` — `{"path": ".atn"?, "data": base64?, "confirm": true, "encoding": label?}` → `{sets, actions, warnings, unsupported}`. Replaces the whole library; undo with `actions.undoLibrary`.
- `actions.save` — `{"path": ".atn"? (omit to return base64 data), "set": name?, "action": name|index?, "skipUnsupported": bool=false}` → `{set, actions:[names], steps, bytes, skipped:[{action, step, id}], path|data}`.
- `actions.list` — `{}` → `{actions:[{name, steps:count, set:name|null}], sets:[name…], recording:name|null, toolRecording:bool}`.
- `actions.get` — `{"action": name|index}` → `{name, steps:[[id, params]…], disabled:[step…], dialogs:[step…], set:name|null, color:str}`.
- `actions.clearAll` — `{"confirm": true}` → `{cleared}`. Undo with `actions.undoLibrary`.
- `actions.reset` — `{"confirm": true, "mode": "replace"|"append"}` → `{set, appended, actions:[names]}`. Restores the `PhotoCraft Basics` set.
- `actions.undoLibrary` — `{}` → `{undone}`. Reverts latest `clearAll`, `reset`, or `replace` without altering document History.
- `actions.newSet` — `{"name": str?}` → `{set}`.
- `actions.assignSet` — `{"action": name|index, "set": name|null}` → `{action, set}`.

### Playback, Recording & Options
- `actions.play` — `{"action": name|index, "from": step?}` → `{action, ran, failed?:{step, id, error}}`. Note: in `0.24.6`, `actions.play` has **no `set` param** in its registered schema (unlike newer upstream docs); resolve duplicates by 0-based index from `actions.list`. Stops at first error while still returning `ok: true` with `failed` populated. Nested calls up to 16 levels; cycles rejected.
- `actions.record` — `{"name": str?, "set": str?}` or `{"action": name|index}` (append) → `{action, index}`.
- `actions.stop` — `{}` → `{action, steps:count}`.
- `actions.allowToolRecording` — `{"enabled": bool?}` → `{enabled:bool}` (toggles painting-tool stroke recording).
- `actions.recordAgain` — `{"action": name|index, "step": index, "params": {}, "revision": u64?}` → `{action, step, id, result}`.
- `actions.setHistory` — `{"singleState": bool}` → `{singleState}` (default `true`).
- `actions.setPlayback` — `{"performance": "accelerated"|"step"|"pause"?, "seconds": 1..60?, "singleState": bool?}` → `{performance, seconds, singleState}`. Agents/CLI/Batch always run immediately.

### Editing Steps & Action Metadata
- `actions.insert` — `{"action": name|index, "id": command_id, "params": {}?, "at": index?}` → `{action, step, id, steps}`.
- `actions.insertMenuItem` — `{"action": name|index, "id": menu_command, "at": index?, "eventKind": "name"|"code"="name"}` → `{action, step, id, steps}`.
- `actions.insertPath` — `{"action": name|index, "name": "work"|"layer"|saved_name, "at": index?}` → `{action, step, id, steps}`.
- `actions.move` — `{"action": name|index, "step": index?, "to": index}` (0-based final index).
- `actions.duplicate` — `{"action": name|index?, "step": index?, "set": name?}` → `{action?, index?, step?, steps?, set?, actions?}`.
- `actions.delete` — `{"action": name|index, "step": index?}` → `{deleted:name}` or `{action, deletedStep, steps:count}`. Whole-action delete refused while recording.
- `actions.toggle` — `{"action": name|index, "step": index?, "enabled": bool?}` → `{action, disabled:[step…]}`.
- `actions.dialog` — `{"action": name|index, "step": index?, "enabled": bool?}` → `{action, dialogs:[step…]}`.
- `actions.rename` — `{"action": name|index, "name": str}` → `{action, index}`.
- `actions.setColor` — `{"action": name|index, "color": ""|"red"|"orange"|"yellow"|"green"|"blue"|"violet"|"gray"}` → `{action, color}`.

### Special Step Commands
- `actions.stopMessage` — `{"message": str, "allowContinue": bool=false}` (headless continues when `allowContinue: true`, else stops).
- `actions.menuItem` — `{"id": menu_command, "eventKind": "name"|"code"="name"}` (headless runs stateless items only).
- `actions.photoshopStep` — `{"event": id, "name": str, "descriptor": base64?}` (imported unmapped `.atn` step; fails at playback, preserved on `actions.save`).
- `actions.conditional` — `{"if": condition, "then": action_name|null, "else": action_name|null, "thenSet": set_name?, "elseSet": set_name?}` → `{if, holds, played, ran?, failed?}`. Conditions include `always|never|isOpen|landscape|square|portrait|modeIsRGB|modeIsCMYK|modeIsGrayscale|modeIsLab|modeIsBitmap|modeIsIndexed|modeIsDuotone|modeIsMultichannel|depth8|depth16|depth32|unsaved|hasSelection|hasLayers|hasAlphaChannels|isBackground|isPixelLayer|isAdjustmentLayer|isShapeLayer|isTypeLayer|isSmartObject|isLayerGroup|isLocked|isVisible|hasPixelMask|hasVectorMask|hasEffects`.

## Batch Automation
- `file.automate.batch` (`needsDocument: false`) — `{"action": name|index|[steps]?, "set": str?, "steps": [[commandId, params]|{"command": id, "params": {}}…], "source": "folder"|"open"="folder", "input": folder|[paths], "errorLog": path?, "suppressOpenOptions": bool=false, "suppressWarnings": bool=false, "overrideOpen": bool=false, "includeNonImages": bool=false, "includeSubfolders": bool=false, "destination": "folder"|"saveAndClose"="folder", "output": folder?, "format": "same"|"png"|"jpg"|"psd"|"tiff"|…="same", "quality": 0..12?, "jpegFormat": "baseline"|"optimized"|"progressive"?, "namingComponents": [{"component": choice}|{"text": str}]?, "compatibility": {"macintosh": bool, "windows": bool, "unix": bool}?, "flatOutput": bool=false, "overrideSaveAs": bool?, "stopOnError": bool=false, "naming": str?, "startingSerial": 1..4294967295=1, "tiffLayers": bool?, "tiffCompression": "none"|"lzw"|"zip"?, "tiffTransparency": bool?, "tiffPyramid": bool=false, "tgaBits": 24|32?, "dpxBits": 8|10|12|16?, "ddsCompression": "none"|"bc1"|"bc2"|"bc3"="none", "ddsMipmaps": bool=false, "maximizeCompatibility": bool?, "pdfSpotPlates": bool=true, "calledActions": [{"name", "steps"}…]?}` → `{files, errors, stopped?, skipped?, errorLog?, documents?}`.

## Color Lookup / LUT Commands
- `image.adjustments.colorLookup.list` (`needsDocument: false`) — `{}` (lists built-in looks).
- `image.adjustments.colorLookup` (`needsDocument: true`) — `{"lut": "none|warm|cool|tealOrange|bleachBypass|fadedFilm|dayForNight|monoContrast|crossProcess"="none", "file": text, "dataOrder": "rgb|bgr"="rgb", "tableOrder": "rgb|bgr"="bgr", "interpolation": "trilinear|tetrahedral"="tetrahedral", "dither": bool=true, "data": text, "dataEncoding": "text|base64"="text", "fileName": text, "lutFormat": "auto|cube|3dl|look"="auto"}`.
- `layer.newAdjustmentLayer.colorLookup` (`needsDocument: true`) — same LUT params plus `{"path": "work"|saved_name|{…path}?, "opacity": 0..1=1, "name": str?, "mode": blend_mode="normal", "clipToPrevious": bool=false}`.
- `file.export.colorLookupTables` (`needsDocument: true`) — `{"path": str? (.cube; omit to return text), "size": 2..129=33, "title": str?, "scope": "all|selected"="all", "layers": [id,…]?}`. **Blocked over the control port in 0.24.6 even when `path` is omitted.**
