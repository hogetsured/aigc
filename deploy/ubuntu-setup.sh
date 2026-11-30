#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/liji-zhijing}"
SERVICE_NAME="liji-zhijing"
PORT="${PORT:-3001}"

echo "==> [1/5] Ensuring 2G swap & Node.js (>=22)..."
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]; then
  echo "Installing Node.js 24 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

echo "==> [2/5] Installing dependencies & building production bundle in ${APP_DIR}..."
cd "${APP_DIR}"
npm config set registry https://registry.npmjs.org
npm ci
npm run build

echo "==> [3/5] Checking .env..."
if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  echo "⚠️  已从 .env.example 生成 ${APP_DIR}/.env，请先编辑填入你的 LLM_API_KEY 后再重启服务："
  echo "    nano ${APP_DIR}/.env && sudo systemctl restart ${SERVICE_NAME}"
fi
chmod 600 "${APP_DIR}/.env"

echo "==> [4/5] Installing systemd service (${SERVICE_NAME})..."
NODE_BIN="$(command -v node)"
NPX_BIN="$(command -v npx)"
sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null <<EOF
[Unit]
Description=Liji Zhijing - 3D Solid Geometry AI Studio
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=${PORT}
ExecStart=${NPX_BIN} tsx server/index.ts
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}"
sudo systemctl restart "${SERVICE_NAME}"

echo "==> [5/5] Opening local firewall (if active) & verifying service health..."
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow "${PORT}/tcp" >/dev/null || true
fi
sleep 2
curl -fsS "http://127.0.0.1:${PORT}/api/health" && echo ""
echo "✅ 部署完成！访问地址: http://$(curl -fsS --max-time 3 ifconfig.me 2>/dev/null || echo '<公网IP>'):${PORT}"
echo "   查看日志: sudo journalctl -u ${SERVICE_NAME} -f"
