# 搬到東京的腳本共用的部分（用 source 載入，不直接執行）。
# 要相容 macOS 內建的 bash 3.2：中文前面的變數一律寫 ${var}。
# 密碼與金鑰只從 Keychain 或 Supabase CLI 拿，不顯示、不寫進儲存庫。
set -euo pipefail
umask 077
export LANG="zh_TW.UTF-8" LC_CTYPE="UTF-8"
export PATH="${PATH}:${HOME}/.orbstack/bin"

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="${REPO}/scripts/tokyo"
OLD_REF="dvlfioarakgddstcwfiu"
STAGING_REF="usnsgpcutztcmnjbqopg"
ORG_ID="nlgwbmtzuusmsssgzute"
NEW_NAME="cooking-recipe-app-tokyo"
STATE="${HOME}/Library/Application Support/tsu-siann-tokyo"
BACKUP_CONFIG="${HOME}/Library/Application Support/tsu-siann-backup/config"
PG_BIN="/opt/homebrew/opt/postgresql@17/bin"
KC="tsu-siann-tokyo"
# TOKYO_TEST=1：只給本機試跑用，「舊」「新」都指到本機的兩套 Supabase
TEST="${TOKYO_TEST:-}"

ok()   { echo "  [OK] $*"; }
warn() { echo "  [注意] $*"; }
die()  { echo "  [停止] $*" >&2; exit 1; }
step() { echo; echo "== $* =="; }

# confirm "說明" 要輸入的字
confirm() {
  local answer
  [ -n "${TEST}" ] && return 0
  echo
  echo "$1"
  echo "確定要做請輸入「$2」，其他任何輸入都會取消："
  read -r answer
  [ "${answer}" = "$2" ] || die "已取消，什麼都沒改。"
}

digest() { printf '%s' "$1" | shasum -a 256 | cut -c1-64; }

kc_get() { security find-generic-password -s "$1" -a "$2" -w 2>/dev/null; }
# 值經標準輸入給 security，不會出現在行程清單
kc_set() { printf 'add-generic-password -U -s %s -a %s -w %s\n' "$1" "$2" "$3" | security -i >/dev/null; }

new_ref() {
  if [ -n "${TEST}" ]; then echo "localtest"; return 0; fi
  local ref
  ref="$(cat "${STATE}/new-ref" 2>/dev/null || true)"
  [[ "${ref}" =~ ^[a-z]{20}$ ]] || die "還不知道東京專案的代號，先跑 bash scripts/tokyo/1-create.sh"
  [ "${ref}" != "${OLD_REF}" ] && [ "${ref}" != "${STAGING_REF}" ] || die "記下的代號是舊專案或測試專案，不能用。"
  echo "${ref}"
}

# 下面兩個在「子 shell」裡設定連線用的環境變數
use_old() {
  if [ -n "${TEST}" ]; then
    export PGHOST=127.0.0.1 PGPORT="${TOKYO_TEST_OLD_PORT:?}" PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres PGSSLMODE=disable
    return 0
  fi
  [ -f "${BACKUP_CONFIG}" ] || die "找不到備份設定檔，先跑 bash scripts/backup-install.sh"
  local key value
  while IFS='=' read -r key value; do
    case "${key}" in PGHOST | PGPORT | PGUSER | PGDATABASE) export "${key}=${value}" ;; esac
  done <"${BACKUP_CONFIG}"
  [ "${PGUSER:-}" = "postgres.${OLD_REF}" ] || die "備份設定檔指的不是舊的正式專案（${PGUSER:-空}）。"
  PGPASSWORD="$(kc_get tsu-siann-backup prod-db)" || die "Keychain 裡沒有舊資料庫密碼。"
  export PGPASSWORD PGSSLMODE=require PGGSSENCMODE=disable PGCONNECT_TIMEOUT=15
}

use_new() {
  if [ -n "${TEST}" ]; then
    export PGHOST=127.0.0.1 PGPORT="${TOKYO_TEST_NEW_PORT:?}" PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres PGSSLMODE=disable
    return 0
  fi
  local ref
  ref="$(new_ref)"
  PGHOST="$(cat "${STATE}/new-pooler-host" 2>/dev/null)" || die "缺少東京專案的連線主機，重跑 1-create.sh"
  PGPASSWORD="$(kc_get "${KC}" new-db)" || die "Keychain 裡沒有東京資料庫密碼。"
  export PGHOST PGPASSWORD PGPORT=5432 PGUSER="postgres.${ref}" PGDATABASE=postgres PGSSLMODE=require PGGSSENCMODE=disable PGCONNECT_TIMEOUT=15
}

old_sql() { (use_old; "${PG_BIN}/psql" -X -q -v ON_ERROR_STOP=1 "$@"); }
new_sql() { (use_new; "${PG_BIN}/psql" -X -q -v ON_ERROR_STOP=1 "$@"); }

# api_key <old|new> <service|publishable>
api_key() {
  if [ -n "${TEST}" ]; then
    local v="TOKYO_TEST_$(echo "$1_$2" | tr 'a-z' 'A-Z')_KEY"
    echo "${!v:?}"
    return 0
  fi
  local ref json
  if [ "$1" = old ]; then ref="${OLD_REF}"; else ref="$(new_ref)"; fi
  json="$(supabase projects api-keys --remote="${ref}" --reveal --output-format json 2>/dev/null)" || die "拿不到 ${ref} 的 API 金鑰，確認 supabase login。"
  if [ "$2" = service ]; then
    echo "${json}" | jq -r '[.. | objects | select(has("api_key"))] | (map(select(.name=="service_role")) + map(select(.type=="secret")))[0].api_key'
  else
    echo "${json}" | jq -r '[.. | objects | select(has("api_key"))] | (map(select(.type=="publishable")) + map(select(.name=="anon")))[0].api_key'
  fi
}

api_url() {
  if [ -n "${TEST}" ]; then
    if [ "$1" = old ]; then echo "${TOKYO_TEST_OLD_API:?}"; else echo "${TOKYO_TEST_NEW_API:?}"; fi
    return 0
  fi
  if [ "$1" = old ]; then echo "https://${OLD_REF}.supabase.co"; else echo "https://$(new_ref).supabase.co"; fi
}

# 某個專案某個 secret 的指紋（SHA-256）
secret_digest() {
  supabase secrets list --remote="$1" --output-format json 2>/dev/null | jq -r --arg n "$2" '.secrets[] | select(.name==$n) | .value'
}

# 東京專案已經正式啟用（Vault 設好了）就不准再清空或覆蓋
new_is_live() {
  [ "$(new_sql -tA -c "select count(*) from vault.secrets where name = 'background_jobs_url'")" != 0 ]
}
