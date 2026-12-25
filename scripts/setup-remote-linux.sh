#!/usr/bin/env bash
set -euo pipefail

# Remote Linux setup helper for ms-photocraft-studio (2 GB RAM safe, never touches /opt).
# Do NOT run this on Windows; execute on your Linux remote or container host only.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASE="v0.24.6"
LINUX_URL="https://github.com/storytold/photocraft/releases/download/${RELEASE}/photocraft-0.24.6-linux-x86_64.tar.gz"
WEB_URL="https://github.com/storytold/photocraft/releases/download/${RELEASE}/photocraft-web-0.24.6.zip"

export PHOTOCRAFT_ROOT="${ROOT}"
export CRAFT_FONT_STORE="${ROOT}/fonts"
export PHOTOCRAFT_MODE="headless"
export PHOTOCRAFT_CLI="${ROOT}/.local-bin/photocraft"

mkdir -p "${ROOT}/.local-bin" "${ROOT}/.local-web" "${ROOT}/PhotoCraftData" "${ROOT}/projects" "${ROOT}/assets_library"

echo "=== 1. Checking existing runtime packages ==="
check_py_mod() {
  python3 -c "import $1" >/dev/null 2>&1
}

MISSING_PY=()
for spec in "onnxruntime:onnxruntime>=1.18.0" "sklearn:scikit-learn>=1.4.0" "numpy:numpy>=1.26.0" "PIL:pillow>=10.0.0" "requests:requests>=2.31.0" "fastembed:fastembed>=0.3.6"; do
  mod="${spec%%:*}"
  pkg="${spec#*:}"
  if check_py_mod "${mod}"; then
    echo "  [OK] Python module '${mod}' already installed"
  else
    echo "  [MISSING] ${pkg}"
    MISSING_PY+=("${pkg}")
  fi
done

if command -v tesseract >/dev/null 2>&1; then
  echo "  [OK] tesseract already installed: $(command -v tesseract)"
else
  echo "  [WARN] tesseract not installed (optional for OCR). Install via your distro package manager if needed."
fi

if [ "${#MISSING_PY[@]}" -gt 0 ]; then
  echo "=== 2. Installing missing lightweight Python packages (user site) ==="
  python3 -m pip install --user --no-cache-dir "${MISSING_PY[@]}"
else
  echo "=== 2. All Python dependencies already satisfied ==="
fi

echo "=== 3. Downloading PhotoCraft ${RELEASE} binaries into .local-bin/ and .local-web/ ==="
if [ ! -e "${ROOT}/.local-bin/photocraft" ]; then
  TMP_TAR="$(mktemp)"
  curl -fsSL "${LINUX_URL}" -o "${TMP_TAR}"
  tar -xzf "${TMP_TAR}" -C "${ROOT}/.local-bin" --strip-components=1
  rm -f "${TMP_TAR}"
  chmod +x "${ROOT}/.local-bin/photocraft" 2>/dev/null || true
  echo "  [OK] Installed Linux binary in ${ROOT}/.local-bin/"
else
  echo "  [OK] Linux binary already present in ${ROOT}/.local-bin/"
fi

if [ -z "$(ls -A "${ROOT}/.local-web" 2>/dev/null)" ]; then
  TMP_ZIP="$(mktemp)"
  curl -fsSL "${WEB_URL}" -o "${TMP_ZIP}"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "${TMP_ZIP}" -d "${ROOT}/.local-web"
  else
    python3 -c "import zipfile, sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "${TMP_ZIP}" "${ROOT}/.local-web"
  fi
  rm -f "${TMP_ZIP}"
  echo "  [OK] Installed photocraft-web in ${ROOT}/.local-web/"
else
  echo "  [OK] photocraft-web already present in ${ROOT}/.local-web/"
fi

echo "=== 4. Running MCP server stdio health check ==="
python3 - <<'PY'
import json, os, subprocess, sys

root = os.environ["PHOTOCRAFT_ROOT"]
server = os.path.join(root, "mcp", "server.py")
proc = subprocess.Popen(
    [sys.executable, server],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True,
    env=os.environ.copy(),
)
def rpc(mid, method, params=None):
    msg = {"jsonrpc": "2.0", "id": mid, "method": method}
    if params is not None:
        msg["params"] = params
    proc.stdin.write(json.dumps(msg) + "\n")
    proc.stdin.flush()
    return json.loads(proc.stdout.readline())

try:
    init = rpc(1, "initialize", {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "linux-check", "version": "1.0"}})
    tools = rpc(2, "tools/list", {})
    names = [t["name"] for t in tools["result"]["tools"]]
    print(f"  [OK] MCP initialized ({init['result']['serverInfo']}), tools={len(names)}: {names}")
finally:
    proc.terminate()
PY

echo "=== Done! To serve photocraft-web on :8080, run: python3 ${ROOT}/scripts/serve-web.py ==="
