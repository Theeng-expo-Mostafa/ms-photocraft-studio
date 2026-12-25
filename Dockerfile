FROM python:3.11-slim

COPY --from=node:22-slim /usr/local /usr/local

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PHOTOCRAFT_ROOT=/app \
    CRAFT_FONT_STORE=/app/fonts \
    PHOTOCRAFT_MODE=headless \
    PHOTOCRAFT_CLI=/app/.local-bin/bin/photocraft-cli \
    PHOTOCRAFT_WEB_DIR=/app/.local-web \
    PHOTOCRAFT_WEB_PORT=8080 \
    STUDIO_PANEL_PORT=8080 \
    PHOTOCRAFT_RELEASE=v0.24.6

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        curl \
        ca-certificates \
        unzip \
        fontconfig \
        tesseract-ocr \
        tesseract-ocr-ara \
        tesseract-ocr-eng \
        libgl1 \
        libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-studio.txt /app/requirements-studio.txt
RUN pip install --no-cache-dir -r /app/requirements-studio.txt

# Download prebuilt PhotoCraft v0.24.6 Linux x86_64 and Web WASM bundles (no Rust compile).
RUN mkdir -p /app/.local-bin /app/.local-web /app/PhotoCraftData /app/projects /app/assets_library /app/studio-brain/vector-memory \
    && curl -fsSL "https://github.com/storytold/photocraft/releases/download/${PHOTOCRAFT_RELEASE}/photocraft-0.24.6-linux-x86_64.tar.gz" \
        -o /tmp/photocraft-linux.tar.gz \
    && tar -xzf /tmp/photocraft-linux.tar.gz -C /app/.local-bin --strip-components=1 \
    && rm -f /tmp/photocraft-linux.tar.gz \
    && curl -fsSL "https://github.com/storytold/photocraft/releases/download/${PHOTOCRAFT_RELEASE}/photocraft-web-0.24.6.zip" \
        -o /tmp/photocraft-web.zip \
    && unzip -q /tmp/photocraft-web.zip -d /app/.local-web \
    && rm -f /tmp/photocraft-web.zip \
    && chmod +x /app/.local-bin/bin/photocraft /app/.local-bin/bin/photocraft-cli /app/.local-bin/photocraft 2>/dev/null || true

COPY studio-panel/package*.json /app/studio-panel/
RUN cd /app/studio-panel && npm install --no-audit --no-fund

COPY . /app
RUN cd /app/studio-panel && npm run build && fc-cache -fv /app/fonts >/dev/null 2>&1 || true

EXPOSE 8080
CMD ["node", "/app/studio-panel/dist/server/index.js"]
