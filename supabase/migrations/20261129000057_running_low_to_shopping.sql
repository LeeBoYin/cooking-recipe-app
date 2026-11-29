-- 快用完了順便加到購物清單（M1d-10；05 UserSettings、16 第三、四節）
-- 個人的選項，預設關閉。打開時由手機在同一次 apply_pantry_changes 帶 p_shopping，資料庫不另外自動加。

alter table public.user_settings
  add column running_low_to_shopping boolean not null default false;

-- 和其他設定一樣：本人讀、本人改（列的限制由既有的 RLS 政策判斷）
grant update (running_low_to_shopping) on public.user_settings to authenticated;
