#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=512}"
export DATA_DIR="${DATA_DIR:-$PWD/data}"
mkdir -p "$DATA_DIR"

# Create z-ai config file if it doesn't exist
if [ ! -f "$PWD/.z-ai-config" ]; then
  cat > "$PWD/.z-ai-config" << 'CONFIGEOF'
{"baseUrl":"https://api.z.ai/api/paas/v4","apiKey":"","chatId":"","diskRetire":true,"stage":"default","token":"","userId":""}
CONFIGEOF
fi

exec node server.js