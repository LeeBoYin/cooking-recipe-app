-- 權限總檢查順手收的兩處（2-80，L0 架構健檢第 5 項）。新的 pgTAP 97_permissions_catalog.sql 會一直盯著這些。
-- 1. friend_code_lookups 的 id 序號：本機（和 CI）的預設權限給了 anon、authenticated USAGE 與 UPDATE（可以 nextval、setval）；
--    正式站沒有。這張表只有 find_by_friend_code（SECURITY DEFINER）會寫，App 用不到序號，收回讓各處一致（正式站上不會有變化）。
revoke all on sequence public.friend_code_lookups_id_seq from anon, authenticated;

-- 2. admin_audit_logs 的「只能新增」觸發函式沒設 search_path（Supabase 安全建議的警告）。函式裡沒有用到任何物件，設成空的不影響行為。
alter function private.admin_audit_logs_immutable() set search_path = '';
