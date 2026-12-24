-- 2-142 想加入：join_requests、限速、作者的清單與處理、通知、清理（02 L〈想加入〉）
-- A 是公開頁的作者；B 是 A 的好友（看得到紀錄，但不是作者）。
begin;
select plan(42);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());
update public.app_config set invite_quota = 2;

create function pg_temp.make_cook(p_user uuid, p_title text)
returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
    values (v_cook, p_user, v_ver, p_title, '2026-12-20', 'published', 'friends', now());
  return v_cook;
end;
$$;
-- 限速按來源算；要多送幾次的測試用不同的來源
create function pg_temp.send(p_token text, p_name text, p_source text default gen_random_uuid()::text)
returns text language sql as $$ select public.submit_join_request(p_token, p_name, p_source) $$;
create function pg_temp.pending() returns integer language sql as
  $$ select count(*)::int from public.join_requests where status = 'pending' $$;

select pg_temp.make_cook(:'a', '三杯雞') as cook \gset
select tests.login_as(:'a');
select token as t1 from public.enable_public_share(:'cook') \gset
select tests.logout();

---------------------------------------------------------------------------
-- 沒有任何 API 角色能直接碰；送出只有 service_role
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok($$select * from public.join_requests$$, '42501', null, '作者也不能直接讀表');
select throws_ok($$select * from public.join_request_attempts$$, '42501', null, '限速的表不能讀');
select throws_ok(format($$select public.submit_join_request('%s', '阿明', 'h')$$, :'t1'), '42501', null, '登入的人不能直接送');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.join_requests$$, '42501', null, '沒登入不能讀');
select throws_ok(format($$select public.submit_join_request('%s', '阿明', 'h')$$, :'t1'), '42501', null, '沒登入不能直接送');
reset role;

---------------------------------------------------------------------------
-- 送出與通知
---------------------------------------------------------------------------
set local role service_role;
select is(public.submit_join_request(:'t1', '  阿明  ', 'phone-1'), 'ok', '送出成功');
reset role;
select is((select name from public.join_requests), '阿明', '名字去掉前後空白');
select is((select cook_id from public.join_requests), :'cook'::uuid, '記下從哪一筆來');
select results_eq(
  format($$select type, actor_count, item_count, post_id from public.notifications where user_id = '%s' and type = 'join_request'$$, :'a'),
  $$values ('join_request', 0, 1, null::uuid)$$, '作者收到一則通知');
select is((select count(*)::int from public.notifications where user_id = :'a' and to_jsonb(notifications)::text like '%阿明%'), 0, '通知不含對方填的名字');

select is(pg_temp.send(:'t1', '阿明'), 'ok', '同一個名字再送當作成功');
select is(pg_temp.pending(), 1, '不多一列');
select is((select item_count from public.notifications where user_id = :'a' and type = 'join_request'), 1, '也不再通知');
select is(pg_temp.send(:'t1', '小花'), 'ok', '另一個人');
select results_eq(
  format($$select count(*)::int, max(item_count) from public.notifications where user_id = '%s' and type = 'join_request'$$, :'a'),
  $$values (1, 2)$$, '還沒讀過的合併成一則');

select throws_ok(format($$select public.submit_join_request('%s', '   ', 'h')$$, :'t1'), '22023', 'invalid_argument', '空白的名字');
select throws_ok(format($$select public.submit_join_request('%s', '%s', 'h')$$, :'t1', repeat('名', 21)), '22023', 'invalid_argument', '超過 20 字');
select is(pg_temp.send('AAAAAAAAAAAAAAAAAAAAAA', '阿明'), 'not_found', '網址不對');

---------------------------------------------------------------------------
-- 限速：同一個來源每小時 3 次、每天 5 次；每位作者最多 20 個沒處理的
---------------------------------------------------------------------------
select is(array[pg_temp.send(:'t1', '甲', 'same'), pg_temp.send(:'t1', '乙', 'same'), pg_temp.send(:'t1', '丙', 'same'), pg_temp.send(:'t1', '丁', 'same')],
  array['ok', 'ok', 'ok', 'limited'], '一小時第 4 次擋下');
update public.join_request_attempts set created_at = now() - interval '2 hours' where source_hash = 'same';
select is(array[pg_temp.send(:'t1', '戊', 'same'), pg_temp.send(:'t1', '己', 'same'), pg_temp.send(:'t1', '庚', 'same')],
  array['ok', 'ok', 'limited'], '一天第 6 次擋下');
select is((select count(*)::int from public.join_requests where name in ('丁', '庚')), 0, '擋下的沒有寫入');

insert into public.join_requests (owner_user_id, cook_id, name)
  select :'a', :'cook', '路人' || n from generate_series(1, 20 - pg_temp.pending()) n;
select is(pg_temp.send(:'t1', '第二十一個'), 'limited', '沒處理的滿 20 個擋下');
select is(pg_temp.send(:'t1', '阿明'), 'ok', '已經在清單裡的名字照樣當作成功');
delete from public.join_requests where name not in ('阿明', '小花');

---------------------------------------------------------------------------
-- 作者的清單與處理
---------------------------------------------------------------------------
select id as ming from public.join_requests where name = '阿明' \gset
select id as hua from public.join_requests where name = '小花' \gset

select tests.login_as(:'b');
select is(public.my_join_requests(), '[]'::jsonb, '別人看不到');
select throws_ok(format($$select * from public.accept_join_request('%s', '%s')$$, :'ming', private.uuid_v7()), 'P0002', 'join_request_not_found', '不能幫別人產生邀請');
select throws_ok(format($$select public.dismiss_join_request('%s')$$, :'ming'), 'P0002', 'join_request_not_found', '不能幫別人略過');
select tests.logout();

select private.uuid_v7() as inv \gset
select tests.login_as(:'a');
select results_eq(
  $$select x ->> 'name', x ->> 'cook_title' from jsonb_array_elements(public.my_join_requests()) x order by 1$$,
  $$values ('小花', '三杯雞'), ('阿明', '三杯雞')$$, '作者看到名字與從哪一筆來');
select token as invite_token from public.accept_join_request(:'ming', :'inv') \gset
select is((select token from public.accept_join_request(:'ming', private.uuid_v7())), :'invite_token', '重送回同一個邀請');
select is(jsonb_array_length(public.my_join_requests()), 1, '處理過的不再列出');
select is((select x ->> 'join_name' from jsonb_array_elements(public.my_invites() -> 'invites') x where x ->> 'id' = :'inv'), '阿明', '我發出的邀請寫給誰');
select is((public.my_invites() ->> 'remaining')::int, 1, '產生邀請才占名額');

-- 名額用完：要求留著
select public.create_invite(private.uuid_v7());
select throws_ok(format($$select * from public.accept_join_request('%s', '%s')$$, :'hua', private.uuid_v7()), 'P0001', 'invite_quota_used', '名額用完時一般邀請的錯誤');
select is(jsonb_array_length(public.my_join_requests()), 1, '名額用完時要求還在');

select lives_ok(format($$select public.dismiss_join_request('%s')$$, :'hua'), '略過');
select lives_ok(format($$select public.dismiss_join_request('%s')$$, :'hua'), '重送算成功');
select throws_ok(format($$select public.dismiss_join_request('%s')$$, :'ming'), 'P0002', 'join_request_not_found', '已經產生邀請的不能略過');
select is(public.my_join_requests(), '[]'::jsonb, '清單空了');

-- 關掉通知：要求照樣收得到，不通知
update public.user_settings set notify = '{"schemaVersion": 1, "join_request": false}' where user_id = :'a';
select tests.logout();
delete from public.notifications where user_id = :'a';
select is(pg_temp.send(:'t1', '阿土'), 'ok', '關掉通知也能送');
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'join_request'), 0, '不通知');

---------------------------------------------------------------------------
-- 停止公開與清理
---------------------------------------------------------------------------
select tests.login_as(:'a');
select public.stop_public_share(:'cook');
select tests.logout();
select is(pg_temp.send(:'t1', '晚到的'), 'not_found', '停止公開後不能再送');
select is(pg_temp.pending(), 1, '已經送出的留著');

-- created_at 改不動（set_timestamps），測試裡先關掉
alter table public.join_requests disable trigger set_timestamps;
update public.join_requests set created_at = now() - interval '31 days' where name in ('阿明', '小花');
alter table public.join_requests enable trigger set_timestamps;
update public.join_request_attempts set created_at = now() - interval '25 hours' where source_hash = 'same';
select private.purge_old_join_requests();
select results_eq(
  $$select (select string_agg(name, ',') from public.join_requests),
           (select count(*)::int from public.join_request_attempts where source_hash = 'same')$$,
  $$values ('阿土', 0)$$, '要求 30 天、限速紀錄 1 天後刪除');

select * from finish();
rollback;
