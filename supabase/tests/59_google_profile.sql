-- 2-26 用 Google 的名字與大頭貼：complete_google_signup 取 Google 的名字、can_import_google_avatar
begin;
select plan(15);

create temp table adm as select tests.create_user('admin@zhusha.test') as id;
grant select on adm to public;
create temp table invs (n int, token text);
do $$
begin
  for i in 1..6 loop
    insert into invs select i, c.token from public.create_invite(private.uuid_v7(), null, 'free', false, (select id from adm)) c;
  end loop;
end;
$$;
grant select on invs to public;

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a01', 'authenticated', 'authenticated', 'a01@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{"full_name":"  王小美  ","name":"別的名字"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a02', 'authenticated', 'authenticated', 'a02@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{"full_name":"一二三四五六七八九十一二三四五六七八九十甲乙丙"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a03', 'authenticated', 'authenticated', 'a03@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{"name":"Amy"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a04', 'authenticated', 'authenticated', 'a04@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a05', 'authenticated', 'authenticated', 'a05@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{"full_name":"   ","name":"Bob"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a06', 'authenticated', 'authenticated', 'a06@zhusha.test', now(),
   '{"provider":"google","providers":["google"]}', '{"full_name":123}', now(), now());

---------------------------------------------------------------------------
-- 名字
---------------------------------------------------------------------------
select tests.login_as('019a9f00-0000-7000-8000-000000000a01');
select public.complete_google_signup((select token from invs where n = 1));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a01'), '王小美', '用 Google 的 full_name，去掉頭尾空白');

select tests.login_as('019a9f00-0000-7000-8000-000000000a02');
select public.complete_google_signup((select token from invs where n = 2));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a02'), '一二三四五六七八九十一二三四五六七八九十', '超過 20 字取前 20 字');

select tests.login_as('019a9f00-0000-7000-8000-000000000a03');
select public.complete_google_signup((select token from invs where n = 3));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a03'), 'Amy', '沒有 full_name 就用 name');

select tests.login_as('019a9f00-0000-7000-8000-000000000a04');
select public.complete_google_signup((select token from invs where n = 4));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a04'), '我', '都沒有才用「我」');

select tests.login_as('019a9f00-0000-7000-8000-000000000a05');
select public.complete_google_signup((select token from invs where n = 5));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a05'), 'Bob', 'full_name 只有空白時改用 name');

select tests.login_as('019a9f00-0000-7000-8000-000000000a06');
select public.complete_google_signup((select token from invs where n = 6));
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a06'), '123', '不是字串的值也不會出錯');

-- App 有傳名字就用 App 的（舊版 App 相容）
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-000000000a07', 'authenticated', 'authenticated', 'a07@zhusha.test', now(),
          '{"provider":"google","providers":["google"]}', '{"full_name":"Google 名"}', now(), now());
create temp table inv7 as select * from public.create_invite(private.uuid_v7(), null, 'free', false, (select id from adm));
grant select on inv7 to public;
select tests.login_as('019a9f00-0000-7000-8000-000000000a07');
select public.complete_google_signup((select token from inv7), '手機給的名字');
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-000000000a07'), '手機給的名字', 'App 有傳名字時照 App 的');

---------------------------------------------------------------------------
-- can_import_google_avatar
---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.can_import_google_avatar()$$, '42501', null, '匿名不能呼叫');
reset role;

select tests.login_as('019a9f00-0000-7000-8000-000000000a01');
select is(public.can_import_google_avatar(), true, '剛註冊、沒有大頭貼：可以');
select tests.logout();

-- 先放一張大頭貼：不能再補
create temp table av as select private.uuid_v7() as id;
grant select on av to public;
select tests.login_as('019a9f00-0000-7000-8000-000000000a01');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/019a9f00-0000-7000-8000-000000000a01/avatar/%s.webp')$$, (select id from av)), '先上傳一個檔');
select lives_ok(format($$select public.set_avatar('%s')$$, (select id from av)), '設定大頭貼');
select is(public.can_import_google_avatar(), false, '已經有大頭貼：不補');
select public.set_avatar(null);
select is(public.can_import_google_avatar(), true, '拿掉後 30 分鐘內仍可以');
select tests.logout();

-- 註冊超過 30 分鐘的帳號不補（已經註冊的帳號）
-- created_at 有觸發器鎖住，測試暫時關掉觸發器來改
set local session_replication_role = replica;
update public.user_profiles set created_at = now() - interval '31 minutes' where user_id = '019a9f00-0000-7000-8000-000000000a01';
set local session_replication_role = origin;
select tests.login_as('019a9f00-0000-7000-8000-000000000a01');
select is(public.can_import_google_avatar(), false, '註冊超過 30 分鐘：不補');
select tests.logout();

-- 停用的帳號不能
update public.user_profiles set created_at = now() where user_id = '019a9f00-0000-7000-8000-000000000a02';
update public.user_profiles set status = 'suspended' where user_id = '019a9f00-0000-7000-8000-000000000a02';
select tests.login_as('019a9f00-0000-7000-8000-000000000a02');
select is(public.can_import_google_avatar(), false, '停用的帳號：不補');
select tests.logout();

select * from finish();
rollback;
