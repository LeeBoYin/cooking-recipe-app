#!/bin/bash
# 每天把正式資料庫備份到這台 Mac（04 ADR-04〈沒有自動備份〉）。只讀正式專案，不寫入。
# 備份資料夾由 Google Drive 電腦版同步到雲端（安裝時自己加，見 04〈試用期的本機備份〉）。
# 平常不直接跑這個檔：先用 scripts/backup-install.sh 安裝，之後由 launchd 排程，
# 要手動跑就點兩下 ~/Backups/tsu-siann/立刻備份.command。
#
# 用法：backup-prod.sh            立刻備份
#       backup-prod.sh --if-due   今天（這台 Mac 的時區）還沒成功過才備份（排程用）
#       backup-prod.sh --status   看最近一份備份與排程狀態
#
# 資料庫密碼只從 macOS Keychain 讀，經 PGPASSWORD 傳給 pg_dump；不寫進任何檔案、紀錄或指令列。
# 要相容 macOS 內建的 bash 3.2：中文前面的變數一律寫 ${var}。
set -euo pipefail
umask 077
export LANG="zh_TW.UTF-8" LC_CTYPE="UTF-8"
# pg_dump 的錯誤訊息固定用英文，下面才比對得到
unset LC_ALL LANGUAGE
export LC_MESSAGES=C

# TSU_BACKUP_* 只給本機測試用（指到別的資料夾、資料庫或 Keychain 項目）
APP_DIR="${TSU_BACKUP_APP_DIR:-${HOME}/Library/Application Support/tsu-siann-backup}"
CONFIG="${TSU_BACKUP_CONFIG:-${APP_DIR}/config}"
BACKUP_DIR="${TSU_BACKUP_DIR:-${HOME}/Backups/tsu-siann}"
LOG="${TSU_BACKUP_LOG:-${HOME}/Library/Logs/tsu-siann-backup.log}"
PG_BIN="${TSU_BACKUP_PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
KEYCHAIN_SERVICE="${TSU_BACKUP_KEYCHAIN_SERVICE:-tsu-siann-backup}"
KEYCHAIN_ACCOUNT="prod-db"
LABEL="today.tsu-siann.backup"
PREFIX="tsu-siann-prod-"
# 超過 14 天的刪掉，但至少留最新的 7 份（Mac 關機幾天也不會刪到只剩一兩份）
KEEP_DAYS=14
KEEP_MIN=7
MIN_BYTES=10240
LOCK="${APP_DIR}/lock"

# 短期的登入資料不備份：還原到別的專案後本來就要重新登入
SKIP_DATA="sessions refresh_tokens mfa_amr_claims mfa_challenges flow_state one_time_tokens saml_relay_states audit_log_entries"
# 備份裡一定要有的資料表；少了代表備份不完整
REQUIRED_TABLES="auth.users public.user_profiles public.cooks public.photos supabase_migrations.schema_migrations"

mkdir -p "${APP_DIR}" "${BACKUP_DIR}" "$(dirname "${LOG}")"
chmod 700 "${APP_DIR}" "${BACKUP_DIR}"
touch "${LOG}"
chmod 600 "${LOG}"

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $*"
  echo "${line}" >>"${LOG}"
  if [ -t 1 ]; then echo "${line}"; fi
}

newest_backup() {
  local f newest=""
  for f in "${BACKUP_DIR}/${PREFIX}"*.dump; do
    [ -e "${f}" ] && newest="${f}"
  done
  echo "${newest}"
}

age_seconds() { echo $(($(date +%s) - $(stat -f %m "$1"))); }

last_success_text() {
  local newest
  newest="$(newest_backup)"
  if [ -z "${newest}" ]; then
    echo "還沒有成功過"
  else
    date -r "$(stat -f %m "${newest}")" '+%Y-%m-%d %H:%M'
  fi
}

# Google Drive 電腦版沒在跑，備份就只在這台 Mac 上
drive_running() {
  [ "${TSU_BACKUP_NO_UI:-}" = 1 ] && return 0
  /usr/bin/pgrep -xq "Google Drive"
}

# 不會自己消失的對話框；12 小時沒人按就收掉，免得擋住隔天的排程
show_failure_dialog() {
  local title="${2:-煮啥備份失敗}"
  if [ "${TSU_BACKUP_NO_UI:-}" = 1 ]; then
    echo "$1" >&2
    return 0
  fi
  /usr/bin/osascript - "$1" "${LOG}" "${title}" >/dev/null 2>>"${LOG}" <<'OSA' || log "對話框沒有顯示"
on run argv
  activate
  set answer to display dialog (item 1 of argv) with title (item 3 of argv) buttons {"打開紀錄", "知道了"} default button "知道了" with icon caution giving up after 43200
  if button returned of answer is "打開紀錄" then do shell script "/usr/bin/open -t " & quoted form of (item 2 of argv)
end run
OSA
}

release_lock() {
  if [ "$(cat "${LOCK}/pid" 2>/dev/null || true)" = "$$" ]; then rm -rf "${LOCK}"; fi
}

PARTIAL=""
ERR_FILE=""
FAIL_REASON=""
FAIL_ADVICE=""

fail() {
  FAIL_REASON="$1"
  FAIL_ADVICE="$2"
  exit 1
}

on_exit() {
  local code=$?
  trap - EXIT
  [ -n "${PARTIAL}" ] && rm -f "${PARTIAL}"
  [ -n "${ERR_FILE}" ] && rm -f "${ERR_FILE}"
  release_lock
  if [ "${code}" -ne 0 ]; then
    [ -n "${FAIL_REASON}" ] || FAIL_REASON="腳本意外中止（代碼 ${code}）"
    [ -n "${FAIL_ADVICE}" ] || FAIL_ADVICE="把紀錄檔交給 Claude 看：${LOG}"
    log "失敗：${FAIL_REASON}"
    show_failure_dialog "原因：${FAIL_REASON}

怎麼辦：${FAIL_ADVICE}

上次成功：$(last_success_text)
處理好之後，點兩下 ~/Backups/tsu-siann/立刻備份.command。"
  fi
  exit "${code}"
}

# 把 pg_dump 的錯誤訊息換成看得懂的原因與下一步
explain_error() {
  local err
  err="$(cat "$1")"
  case "${err}" in
    *"password authentication failed"*)
      fail "資料庫密碼不對" "到終端機重設 Keychain 裡的密碼：
security add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w
如果你在 Supabase 重設過密碼，GitHub 的 secret SUPABASE_DB_PASSWORD_PRODUCTION 也要一起改。" ;;
    *"could not translate host name"* | *"Network is unreachable"* | *"timeout expired"* | *"Connection refused"* | *"Operation timed out"*)
      fail "連不到資料庫" "確認網路正常後再跑一次。網路正常還是不行，到 Supabase 後台看正式專案是不是被暫停了。" ;;
    *"Tenant or user not found"* | *"ENOTFOUND"*)
      fail "連線位址或帳號不對" "到 Supabase 後台 → Connect → Session pooler 複製新的連線字串，刪掉設定檔「${CONFIG}」，再跑一次 bash scripts/backup-install.sh。" ;;
    *"server version mismatch"*)
      fail "pg_dump 版本比資料庫舊" "資料庫升級過了。請 Claude 把備份用的 PostgreSQL 版本跟著升。" ;;
    *"permission denied"*)
      fail "有一張表沒有讀取權限" "資料庫結構可能變了，把紀錄檔交給 Claude 看：${LOG}" ;;
    *)
      fail "pg_dump 失敗" "把紀錄檔交給 Claude 看：${LOG}" ;;
  esac
}

read_config() {
  [ -f "${CONFIG}" ] || fail "找不到設定檔" "到專案資料夾跑一次：bash scripts/backup-install.sh"
  local key value
  while IFS='=' read -r key value; do
    case "${key}" in
      PGHOST | PGPORT | PGUSER | PGDATABASE | PGSSLMODE) export "${key}=${value}" ;;
    esac
  done <"${CONFIG}"
  export PGSSLMODE="${PGSSLMODE:-require}" PGGSSENCMODE=disable PGCONNECT_TIMEOUT=15
}

db_password() {
  /usr/bin/security find-generic-password -s "${KEYCHAIN_SERVICE}" -a "${KEYCHAIN_ACCOUNT}" -w 2>/dev/null
}

run_dump() {
  local password attempt table
  password="$(db_password)" ||
    fail "Keychain 裡沒有資料庫密碼（或 Keychain 鎖住了）" "到終端機執行，照提示輸入密碼：
security add-generic-password -U -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w"

  local args=(-Fc --no-password -n public -n private -n auth -n storage -n supabase_migrations)
  # Supabase 的向量儲存內部表，postgres 帳號鎖不了，我們也沒用
  args+=(-T storage.buckets_vectors -T storage.vector_indexes)
  for table in ${SKIP_DATA}; do args+=("--exclude-table-data=auth.${table}"); done

  # 剛從睡眠醒來時網路常常還沒好，連不上就等一下再試
  for attempt in 1 2 3; do
    if PGPASSWORD="${password}" /usr/bin/caffeinate -i "${PG_BIN}/pg_dump" "${args[@]}" -f "${PARTIAL}" 2>"${ERR_FILE}"; then
      return 0
    fi
    cat "${ERR_FILE}" >>"${LOG}"
    case "$(cat "${ERR_FILE}")" in
      *"could not translate host name"* | *"Network is unreachable"* | *"timeout expired"* | *"Operation timed out"*)
        [ "${attempt}" -lt 3 ] || break
        log "連線失敗，60 秒後再試（第 ${attempt} 次）"
        sleep 60
        ;;
      *) break ;;
    esac
  done
  explain_error "${ERR_FILE}"
}

# 檔案不是空的、目錄裡有主要的資料表、整份解得開（--list 只看目錄，抓不到檔案截斷）
verify_dump() {
  local size toc table
  size="$(stat -f %z "${PARTIAL}")"
  [ "${size}" -ge "${MIN_BYTES}" ] || fail "備份檔太小（${size} bytes）" "把紀錄檔交給 Claude 看：${LOG}"
  toc="$("${PG_BIN}/pg_restore" --list "${PARTIAL}" 2>>"${LOG}")" ||
    fail "備份檔讀不出目錄" "再跑一次；還是一樣就把紀錄檔交給 Claude 看：${LOG}"
  for table in ${REQUIRED_TABLES}; do
    case "${toc}" in
      *" TABLE DATA ${table%.*} ${table#*.} "*) ;;
      *) fail "備份裡少了資料表 ${table}" "資料庫結構可能變了，請 Claude 檢查 scripts/backup-prod.sh。" ;;
    esac
  done
  "${PG_BIN}/pg_restore" -f /dev/null "${PARTIAL}" 2>>"${LOG}" ||
    fail "備份檔解不開（可能截斷了）" "確認磁碟空間後再跑一次。"
}

prune_old() {
  local files=() f i cutoff
  for f in "${BACKUP_DIR}/${PREFIX}"*.dump; do
    [ -e "${f}" ] && files+=("${f}")
  done
  cutoff=$(($(date +%s) - KEEP_DAYS * 86400))
  # 檔名帶時間，字母順序就是新舊順序；最新的 KEEP_MIN 份不動
  for ((i = 0; i < ${#files[@]} - KEEP_MIN; i++)); do
    if [ "$(stat -f %m "${files[i]}")" -lt "${cutoff}" ]; then
      rm -f "${files[i]}"
      log "刪掉舊備份 $(basename "${files[i]}")"
    fi
  done
}

status() {
  local newest
  newest="$(newest_backup)"
  if [ -z "${newest}" ]; then
    echo "還沒有備份"
  else
    echo "最近一份：${newest}"
    echo "時間：$(last_success_text)（$(($(age_seconds "${newest}") / 86400)) 天前）"
    echo "份數：$(ls "${BACKUP_DIR}/${PREFIX}"*.dump 2>/dev/null | wc -l | tr -d ' ')"
  fi
  if drive_running; then
    echo "Google Drive：有在跑（雲端那份到 drive.google.com 左邊的「電腦」看）"
  else
    echo "Google Drive：沒在跑，備份只在這台 Mac 上"
  fi
  if launchctl print "gui/$(id -u)/${LABEL}" >/dev/null 2>&1; then
    echo "排程：已載入"
  else
    echo "排程：沒有載入（跑 bash scripts/backup-install.sh）"
  fi
  echo "紀錄檔：${LOG}"
}

main() {
  local mode="${1:-}"
  case "${mode}" in
    "" | --if-due) ;;
    --status)
      status
      return 0
      ;;
    *)
      echo "用法：$0 [--if-due | --status]" >&2
      return 2
      ;;
  esac

  local newest
  newest="$(newest_backup)"
  if [ "${mode}" = "--if-due" ] && [ -n "${newest}" ] &&
    [ "$(date -r "$(stat -f %m "${newest}")" '+%Y-%m-%d')" = "$(date '+%Y-%m-%d')" ]; then
    return 0
  fi

  # 紀錄檔只留最後 500 行
  if [ "$(wc -l <"${LOG}")" -gt 500 ]; then
    tail -n 500 "${LOG}" >"${LOG}.tmp"
    cat "${LOG}.tmp" >"${LOG}"
    rm -f "${LOG}.tmp"
  fi

  if ! mkdir "${LOCK}" 2>/dev/null; then
    local holder
    holder="$(cat "${LOCK}/pid" 2>/dev/null || true)"
    if [ -n "${holder}" ] && kill -0 "${holder}" 2>/dev/null; then
      log "已經有另一個備份在跑，這次略過"
      return 0
    fi
    rm -rf "${LOCK}"
    mkdir "${LOCK}"
  fi
  echo "$$" >"${LOCK}/pid"
  trap on_exit EXIT
  trap 'exit 130' INT TERM HUP

  log "開始備份"
  [ -x "${PG_BIN}/pg_dump" ] || fail "找不到 pg_dump" "到終端機執行：brew install postgresql@17"
  read_config

  # 寫到一半的檔案放在不同步的資料夾，寫完驗過才搬進備份資料夾，Drive 才不會上傳半份
  rm -f "${BACKUP_DIR}/"*.partial "${APP_DIR}/"*.partial
  local final
  final="${BACKUP_DIR}/${PREFIX}$(date '+%Y-%m-%d_%H%M%S').dump"
  PARTIAL="${APP_DIR}/$(basename "${final}").partial"
  ERR_FILE="$(mktemp "${APP_DIR}/err.XXXXXX")"

  run_dump
  verify_dump
  mv "${PARTIAL}" "${final}"
  PARTIAL=""
  prune_old

  local summary
  summary="$(basename "${final}")（$(du -h "${final}" | awk '{print $1}')）"
  log "完成：${summary}"
  report_success
  # 成功不跳通知；Drive 沒在跑才提醒，不然雲端那份會一直停在舊的
  if ! drive_running; then
    log "Google Drive 電腦版沒在跑"
    show_failure_dialog "備份完成了，但 Google Drive 電腦版沒在跑，這份只在這台 Mac 上。

怎麼辦：打開 Google Drive 電腦版，確認 ~/Backups/tsu-siann 有在同步（偏好設定 → 我的 Mac）。" "煮啥備份沒上傳到雲端"
  fi
}

# 備份成功時在正式資料庫的錯誤紀錄記一筆（source backup、kind backup_ok），資料庫每天早上檢查：超過 2 天沒有就推播給管理員。
# 只寫這一筆、不帶檔名或大小；寫不進去不算備份失敗，記在紀錄檔就好（下次成功會再寫）。
report_success() {
  local password
  password="$(db_password)" || { log "沒有回報備份成功：讀不到 Keychain 的密碼"; return 0; }
  if PGPASSWORD="${password}" "${PG_BIN}/psql" --no-password -X -q -v ON_ERROR_STOP=1 \
      -c "select private.log_error('backup', 'backup_ok', 'mac', 'info')" >/dev/null 2>>"${LOG}"; then
    log "已回報備份成功"
  else
    log "沒有回報備份成功（不影響備份檔）"
  fi
}

main "$@"
