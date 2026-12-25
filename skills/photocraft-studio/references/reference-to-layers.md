# Reference-to-Layers Playbook (English Only)

Structured workflow for turning any visual reference into an original, layered, editable PhotoCraft-Mobde3 document without copying the source artwork.

## 1. The 8-Axis Reference Analysis
Before building any layer, break down the reference along eight axes:
1. **Shot:** Framing and ratio (`ig_3_4` `1080x1440`, `ig_4_5` `1080x1350`, `reel_9_16` `1080x1920`, `yt_16_9` `1280x720` / `1920x1080`), eye-level vs low/high angle.
2. **Lens:** Focal feel (wide environmental vs tight product macro), depth of field.
3. **Subject:** Primary focal object/person, silhouette, pose, and clean separation zone.
4. **Scene:** Background environment, horizon, textures, foreground props.
5. **Visual Details:** Accents, rim highlights, badges, strokes, surface finish (matte, glossy, glass).
6. **Cinematography:** Key light direction (match `dropShadow` angle!), color temperature, shadow softness, contrast ratio.
7. **Text:** Hierarchy (headline, subhead, CTA), word count, font mood (geometric sans `IBM Plex Sans Arabic`/`Tajawal` vs display `Lalezar` vs luxury serif `Amiri`), alignment.
8. **Style:** Overall aesthetic (Dark Neon, Editorial Minimal, Luxury Noir, Bold Promo).

## 2. The 3-Point Anti-Copy Rule
Never replicate a reference 1:1. Always change **all three**:
1. **Brand Palette (`60/30/10`):** Map into a distinct profile from `studio-brain/brand_profiles.json` (`primary_60` base, `secondary_30` support/type, `accent_10` highlight/CTA/stroke).
2. **Original Subject & Assets:** Use the owner's product/photo/cutout or freshly sourced/generated imagery — never trace or reuse copyrighted focal subjects.
3. **Layout & Safe Zone:** Reposition copy and focal weight inside the target platform's safe zone (and keep YouTube `yt_16_9` clear of the bottom-right timestamp badge `x >= 80%, y >= 82%`).

## 3. Standard 4-Layer PhotoCraft Stack (Bottom → Top)
1. **Layer 1 — Background:** Solid fill / gradient / scene image (`file.new` or `open_file`).
2. **Layer 2 — Subject / Mask:** Isolated subject (`mobde3.addLayer`, `layer.layerMask.revealSelection`, or placed above headline for `text_behind_subject_template`).
3. **Layer 3 — Adjustments & Lighting:** Non-destructive adjustment layers (`layer.newAdjustmentLayer.curves`, `levels`, `hueSaturation`, `colorBalance`, `vibrance`, `brightnessContrast`, `photoFilter`, `gradientMap`).
4. **Layer 4 — Arabic RTL Typography:** `add_styled_text_layer` (`direction: "rtl"`, `language: "ar"`, explicit newline before mixed English brand tokens when needed) + separate `layer.layerStyle.dropShadow` / `stroke`.

## 4. Async Offline Subject Cutout Flow (`subject_cutout_offline`)
1. Run `run_recipe("subject_cutout_offline", {...})` — exports `M3RG` via `mobde3.export` and starts `mobde3.task.start` (`op: "background.remove"`). Capture returned `task` ID.
2. Poll `photocraft_call("mobde3.task.poll", {"task": "<id>"})` until `state == "done"` (handle `failed` / `cancelled`).
3. Place cutout as a new layer: `photocraft_call("mobde3.addLayer", {"path": "<result.path>", "name": "Subject Cutout"})`.
4. To extract a selection instead of a transparent layer, use `op: "subject.mask"` followed by `mobde3.selectFromMask` and `layer.layerMask.revealSelection`.
5. For text-behind-subject, order layers bottom-to-top: `Background` -> `Headline Behind Subject` -> `Subject Cutout` (`layer.arrange.bringToFront` or `layer.moveTo`).

## 5. Mandatory Verification Loop
`get_state()` -> execute changes -> `get_preview()` -> inspect exported PNG visually -> fix any clipping, contrast, safe-zone, or BiDi wrap issue -> `save_document("...psd" or "...pcraft")` -> save proven workflows with `save_learned_recipe()`.
