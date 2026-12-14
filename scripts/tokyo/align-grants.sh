#!/bin/bash
# 讓東京專案 public 的權限和舊專案完全一樣。新開的專案預設權限可能比舊專案寬。
# 做法：收回 anon、authenticated、service_role 的權限，再照舊專案的內容授權一次（一次全部成功或全部不做）。
# 2-deploy.sh 會自動呼叫；也可以單獨重跑。舊專案只讀。
source "$(dirname "$0")/lib.sh"
new_ref >/dev/null
tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
trap 'rm -rf "${tmp}"' EXIT

{
  roles="anon, authenticated, service_role"
  for kind in tables sequences functions; do
    echo "revoke all on all ${kind} in schema public from ${roles};"
    echo "alter default privileges for role postgres in schema public revoke all on ${kind} from ${roles};"
  done
  (use_old; "${PG_BIN}/pg_dump" --schema-only -n public -n private) |
    grep -E '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES FOR ROLE postgres) '
} >"${tmp}/grants.sql"
new_sql --single-transaction -f "${tmp}/grants.sql" >/dev/null
ok "權限已對齊舊專案（$(grep -c . "${tmp}/grants.sql") 行）"
