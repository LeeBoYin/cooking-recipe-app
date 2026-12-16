#!/bin/bash
# 安裝或移除每天自動備份正式資料庫的排程（只影響這台 Mac）。
# 用法：bash scripts/backup-install.sh              安裝或更新（改過 backup-prod.sh 後要重跑一次）
#       bash scripts/backup-install.sh --uninstall  移除排程；備份檔留著
#
# 安裝時會問兩樣東西：
#   1. Supabase 後台 → 正式專案 → Connect → Session pooler 的連線字串（裡面是 [YOUR-PASSWORD]，不用填）
#   2. 資料庫密碼：由 macOS 的 security 指令詢問，直接存進 Keychain
# 要相容 macOS 內建的 bash 3.2：中文前面的變數一律寫 ${var}。
set -euo pipefail
umask 077
export LANG="zh_TW.UTF-8" LC_CTYPE="UTF-8"

REPO_SCRIPT="$(cd "$(dirname "$0")" && pwd)/backup-prod.sh"
APP_DIR="${HOME}/Library/Application Support/tsu-siann-backup"
BACKUP_DIR="${HOME}/Backups/tsu-siann"
LOG="${HOME}/Library/Logs/tsu-siann-backup.log"
LABEL="today.tsu-siann.backup"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
RUN_NOW="${BACKUP_DIR}/立刻備份.command"
KEYCHAIN_SERVICE="tsu-siann-backup"
KEYCHAIN_ACCOUNT="prod-db"
# 正式專案的資料庫帳號；貼成別的專案（例如測試專案）就擋下來
PROD_USER="postgres.jgenmhtionnxpbtlcagw"
DOMAIN="gui/$(id -u)"

die() {
  echo "$*" >&2
  exit 1
}

unload() {
  launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
}

if [ "${1:-}" = "--uninstall" ]; then
  unload
  rm -f "${PLIST}" "${RUN_NOW}"
  rm -rf "${APP_DIR}"
  echo "排程已移除。備份檔還在 ${BACKUP_DIR}。"
  echo "要連 Keychain 裡的密碼一起刪掉，執行："
  echo "  security delete-generic-password -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT}"
  exit 0
fi
[ -z "${1:-}" ] || die "用法：$0 [--uninstall]"

[ -f "${REPO_SCRIPT}" ] || die "找不到 ${REPO_SCRIPT}"
[ -x /opt/homebrew/opt/postgresql@17/bin/pg_dump ] || die "先安裝 pg_dump：brew install postgresql@17"

mkdir -p "${APP_DIR}" "${BACKUP_DIR}" "${HOME}/Library/LaunchAgents" "${HOME}/Library/Logs"
chmod 700 "${APP_DIR}" "${BACKUP_DIR}"

# 正式專案換過（例如搬機房）：舊的連線資訊和密碼一起丟掉重問，不然會繼續備份舊專案
if [ -f "${APP_DIR}/config" ] && ! grep -qx "PGUSER=${PROD_USER}" "${APP_DIR}/config"; then
  echo "備份設定指的是另一個專案，重新設定。"
  rm -f "${APP_DIR}/config"
  security delete-generic-password -s "${KEYCHAIN_SERVICE}" -a "${KEYCHAIN_ACCOUNT}" >/dev/null 2>&1 || true
fi

# 連線資訊（不含密碼）
if [ ! -f "${APP_DIR}/config" ]; then
  echo "貼上 Session pooler 的連線字串（postgresql://...:[YOUR-PASSWORD]@...），按 Enter："
  read -r conn
  pattern='^postgres(ql)?://([^:@/]+)(:.*)?@([^:/@]+):([0-9]+)/([A-Za-z0-9_]+)'
  [[ "${conn}" =~ ${pattern} ]] || die "看不懂這個連線字串。"
  user="${BASH_REMATCH[2]}"
  host="${BASH_REMATCH[4]}"
  port="${BASH_REMATCH[5]}"
  database="${BASH_REMATCH[6]}"
  unset conn
  case "${host}" in
    *.pooler.supabase.com) ;;
    *) die "要用 Session pooler（主機是 *.pooler.supabase.com），直接連線只有 IPv6。" ;;
  esac
  [ "${user}" = "${PROD_USER}" ] || die "這不是正式專案的 Session pooler（帳號應該是 ${PROD_USER}）。"
  [ "${port}" = "5432" ] || die "要用 Session pooler（port 5432），不是 Transaction pooler（6543）。"
  printf 'PGHOST=%s\nPGPORT=%s\nPGUSER=%s\nPGDATABASE=%s\n' "${host}" "${port}" "${user}" "${database}" >"${APP_DIR}/config"
fi

# 密碼：只確認項目在不在，不讀出來
if ! security find-generic-password -s "${KEYCHAIN_SERVICE}" -a "${KEYCHAIN_ACCOUNT}" >/dev/null 2>&1; then
  echo
  echo "接下來輸入正式資料庫的密碼（打兩次，畫面不會顯示），會存進 Keychain："
  security add-generic-password -U -s "${KEYCHAIN_SERVICE}" -a "${KEYCHAIN_ACCOUNT}" -w
fi

# 排程跑的是這份複本，切分支或刪掉 worktree 都不受影響
cp "${REPO_SCRIPT}" "${APP_DIR}/backup-prod.sh"
chmod 700 "${APP_DIR}/backup-prod.sh"

cat >"${RUN_NOW}" <<EOF
#!/bin/bash
/bin/bash "${APP_DIR}/backup-prod.sh"
echo
read -r -p "按 Enter 關閉"
EOF
chmod 700 "${RUN_NOW}"

# 每天 13:00 和登入時檢查一次，今天還沒成功過才備份。
# Mac 睡著錯過的時間醒來會補跑；關機錯過的靠登入時那一次。
cat >"${PLIST}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${APP_DIR}/backup-prod.sh</string>
    <string>--if-due</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>13</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG}</string>
  <key>StandardErrorPath</key>
  <string>${LOG}</string>
</dict>
</plist>
EOF
chmod 644 "${PLIST}"
plutil -lint "${PLIST}" >/dev/null

unload
launchctl enable "${DOMAIN}/${LABEL}"
# bootout 是非同步的，剛移除馬上載入偶爾會失敗
for attempt in 1 2 3 4 5; do
  if launchctl bootstrap "${DOMAIN}" "${PLIST}" 2>/dev/null; then break; fi
  [ "${attempt}" -lt 5 ] || die "排程載入失敗：launchctl bootstrap ${DOMAIN} ${PLIST}"
  sleep 1
done

echo
echo "安裝好了。"
echo "- 今天還沒備份的話，現在就會在背景跑一次；成功不跳通知，失敗會跳對話框"
echo "- 手動備份：點兩下 ${RUN_NOW}"
echo "- 看狀態：bash scripts/backup-prod.sh --status"
echo "- 備份檔：${BACKUP_DIR}（留 14 天，至少 7 份）"
echo
if [ -d "/Applications/Google Drive.app" ]; then
  echo "還沒加過的話，讓 Google Drive 同步備份資料夾（只要做一次）："
else
  echo "還要裝 Google Drive 電腦版（https://www.google.com/drive/download/），再讓它同步備份資料夾："
fi
echo "  Google Drive 偏好設定（Preferences）→ 我的 Mac（My Mac）→ 新增資料夾 → 選 ${BACKUP_DIR} → 「與 Google 雲端硬碟同步」（Sync with Google Drive）"
echo "  加好後到 drive.google.com 左邊的「電腦」確認看得到備份檔。資料夾不要分享給別人。"
