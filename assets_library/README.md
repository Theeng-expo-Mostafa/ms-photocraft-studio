# Local Assets Library (`assets_library`)

Place local stock images, brand cutouts, textures, and vector icons here for offline search via `custom/mobde3_custom_helper.py` (`images.search` -> `local_assets`).

- **Supported formats:** `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`
- **Search behavior:** Matches filenames (and relative subfolder names) against the raw query (including Arabic text) and the translated English query.
- **Safety:** `images.download` only copies local `file://` items whose resolved paths stay inside this directory.
