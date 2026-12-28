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

## 4. Native Offline Subject Cutout Flow
1. Run `run_recipe("subject_cutout_offline", {"subject_layer_name":"Subject Cutout"})` on the intended active pixel layer.
2. Inspect the independent Subject Cutout layer and refine its edges if needed. The original is not erased; no asynchronous Mobde3 polling is required.
3. To separate and clean, run `separate_subject_and_clean_bg` with the verified background layer name. Content-Aware Fill writes a new layer below the cutout.
4. A failed/empty subject selection stops before copying pixels. Reconstructing an occluded background is approximate, so always inspect the exported preview.
5. For text-behind-subject, order layers below the cutout and above the background.

## 5. Mandatory Verification Loop
`get_state()` -> execute changes -> `get_preview()` -> inspect exported PNG visually -> fix any clipping, contrast, safe-zone, or BiDi wrap issue -> `save_document("...psd" or "...pcraft")` -> save proven workflows with `save_learned_recipe()`.
