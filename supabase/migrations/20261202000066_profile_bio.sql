-- 1-15 個人檔案：一句自我介紹，與「最近刪除」要用的保留天數

alter table public.user_identities
  add column bio text check (bio is null or btrim(bio) <> '');

-- 長度依 app_config.text_limits.bio（預設 100 字）；超過回 22001
create function private.user_identities_check_bio()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('bio', new.bio);
  return new;
end;
$$;

create trigger user_identities_check_bio before insert or update of bio on public.user_identities
  for each row execute function private.user_identities_check_bio();

grant update (display_name, bio) on public.user_identities to authenticated;

-- 刪除後可以復原的天數。app_config 不開放給 App 直接讀，最近刪除要顯示到期日，所以用函式回傳
create function public.deletion_retention_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select a.soft_delete_retention_days from public.app_config a;
$$;

revoke all on function public.deletion_retention_days() from public, anon;
grant execute on function public.deletion_retention_days() to authenticated;
