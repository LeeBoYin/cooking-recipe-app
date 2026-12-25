-- 每人的邀請名額改成 10（02 M）。
-- 只改還停在舊預設值的設定；後台改成別的數字的不動。
alter table public.app_config alter column invite_quota set default 10;
update public.app_config set invite_quota = 10 where invite_quota = 5;
