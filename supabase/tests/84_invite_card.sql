-- invite_card、close_invite_card（2-47）：出現與收起的條件。時間用直接改資料列模擬
begin;
select plan(37);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
update public.app_config set invite_quota = 5, max_users = 100;

-- 造一筆已發佈的紀錄（p_ago＝多久以前發佈）
create function pg_temp.publish(p_user uuid, p_ago interval default '0') returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at)
    values (v_cook, p_user, v_ver, '紅燒肉', current_date, 'published', now() - p_ago);
  return v_cook;
end;
$$;
-- 直接改狀態（shown／closed＝多久以前，null＝沒有）
create function pg_temp.set_card(p_user uuid, p_count int, p_shown interval, p_closed interval) returns void language sql as $$
  update public.user_settings set invite_card = jsonb_strip_nulls(jsonb_build_object(
    'schemaVersion', 1, 'appearances', p_count, 'shownAt', now() - p_shown, 'closedAt', now() - p_closed))
  where user_id = p_user;
$$;
create function pg_temp.make_invite(p_user uuid, p_ago interval, p_status text default 'revoked') returns void language sql as $$
  insert into public.invites (id, plan, status, invited_by, counts_toward_quota, befriend_inviter, expires_at, created_at, token)
    values (private.uuid_v7(), 'free', p_status, p_user, true, true, now() + interval '14 days', now() - p_ago,
            case when p_status = 'pending' then private.new_invite_token() end);
$$;
create function pg_temp.state(p_user uuid) returns jsonb language sql as
  $$ select invite_card from public.user_settings where user_id = p_user $$;
-- invite_card() 是以呼叫的人為準；換人呼叫後回到超級使用者好改資料
create function pg_temp.card(p_user uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_user);
  v := public.invite_card();
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.close(p_user uuid) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform public.close_invite_card();
  perform tests.logout();
end;
$$;

-- 第一次：要發佈過紀錄
select is(pg_temp.card(:'alice')->>'show', 'false', '沒發佈過紀錄不出現');
-- 2-79：狀態沒變時不鎖、不寫（這一列在這個交易裡還沒被改過，xmax 有值就是被鎖過）
select is((select xmax::text from public.user_settings where user_id = :'alice'), '0', '狀態沒變時不鎖設定列');
insert into public.cooks (id, user_id, title, cooked_on) values (private.uuid_v7(), :'alice', '草稿', current_date);
select is(pg_temp.card(:'alice')->>'show', 'false', '只有草稿不算');
select pg_temp.publish(:'alice', interval '100 days') as c1 \gset
select is(pg_temp.card(:'alice'), '{"show": true, "remaining": 5, "started": "first"}'::jsonb, '發佈過就出現，不限多久以前');
select is(pg_temp.state(:'alice')->>'appearances', '1', '算出現一次');
select is(pg_temp.card(:'alice'), '{"show": true, "remaining": 5, "started": null}'::jsonb, '再打開照樣顯示，不重算');
select is(pg_temp.state(:'alice')->>'appearances', '1', '次數沒有增加');
-- 2-79：存的時間是別的時區格式，比的是時間本身
set local timezone = 'Asia/Taipei';
select pg_temp.set_card(:'alice', 1, interval '1 day', null);
reset timezone;
select is(pg_temp.card(:'alice')->>'show', 'true', '存的時間是別的時區格式也照樣顯示');
select ok(pg_temp.state(:'alice')->>'shownAt' like '%+08:00', '時間一樣只是時區格式不同，不重寫');

-- 7 天內沒按按鈕就一直在；滿 7 天自己收起
select pg_temp.set_card(:'alice', 1, interval '6 days 23 hours', null);
select is(pg_temp.card(:'alice')->>'show', 'true', '不到 7 天還在');
select pg_temp.set_card(:'alice', 1, interval '8 days', null);
select is(pg_temp.card(:'alice')->>'show', 'false', '滿 7 天自己收起');
select is((pg_temp.state(:'alice')->>'closedAt')::timestamptz, now() - interval '1 day', '收起時間是第 7 天');
select ok(not pg_temp.state(:'alice') ? 'shownAt', 'shownAt 清掉');

-- 按按鈕收起
select pg_temp.set_card(:'alice', 1, interval '1 hour', null);
select pg_temp.close(:'alice');
select is((pg_temp.state(:'alice')->>'closedAt')::timestamptz, now(), '收起時記 closedAt');
select is(pg_temp.card(:'alice')->>'show', 'false', '收起後不再出現');
select pg_temp.set_card(:'alice', 1, null, interval '10 days');
select pg_temp.close(:'alice');
select is((pg_temp.state(:'alice')->>'closedAt')::timestamptz, now() - interval '10 days', '沒有正在顯示時 close 不動');

-- 再出現要三件事同時成立
select pg_temp.publish(:'alice', interval '1 hour') as c2 \gset
select pg_temp.set_card(:'alice', 1, null, interval '29 days');
select is(pg_temp.card(:'alice')->>'show', 'false', '收起不到 30 天');
select pg_temp.set_card(:'alice', 1, null, interval '31 days');
select pg_temp.make_invite(:'alice', interval '29 days');
select is(pg_temp.card(:'alice')->>'show', 'false', '30 天內產生過邀請（撤銷的也算）');
delete from public.invites where invited_by = :'alice';
select pg_temp.make_invite(:'alice', interval '31 days');
update public.cooks set published_at = now() - interval '25 hours' where id = :'c2';
select is(pg_temp.card(:'alice')->>'show', 'false', '24 小時內沒發佈');
update public.cooks set published_at = now() - interval '1 hour', deleted_at = now() where id = :'c2';
select is(pg_temp.card(:'alice')->>'show', 'false', '剛發佈但刪掉了不算');
update public.cooks set deleted_at = null where id = :'c2';
select is(pg_temp.card(:'alice')->>'started', 'again', '三件事都成立就再出現');
select is(pg_temp.state(:'alice')->>'appearances', '2', '第二次');

-- 7 天收起的也要從第 7 天起算 30 天
select pg_temp.set_card(:'alice', 2, interval '36 days', null);
select is(pg_temp.card(:'alice')->>'show', 'false', '出現後 36 天：第 7 天收起，還不到 30 天');
select pg_temp.set_card(:'alice', 2, interval '38 days', null);
select is(pg_temp.card(:'alice')->>'started', 'again', '出現後 38 天：同一次呼叫收起並開始第三次');
select is(pg_temp.state(:'alice')->>'appearances', '3', '第三次');

-- 最多 3 次
select pg_temp.set_card(:'alice', 3, null, interval '100 days');
select is(pg_temp.card(:'alice')->>'show', 'false', '出現過 3 次就不再出現');

-- 名額用完、全站額滿
select pg_temp.set_card(:'alice', 1, interval '1 day', null);
select pg_temp.make_invite(:'alice', interval '1 day', 'pending') from generate_series(1, 5);
select is(pg_temp.card(:'alice'), '{"show": false, "remaining": 0, "started": null}'::jsonb, '名額用完：正在顯示的收起');
select ok(pg_temp.state(:'alice') ? 'closedAt' and not pg_temp.state(:'alice') ? 'shownAt', '記成收起');
delete from public.invites where invited_by = :'alice';
select pg_temp.make_invite(:'alice', interval '1 day', 'pending') from generate_series(1, 2);
select pg_temp.set_card(:'alice', 1, interval '1 day', null);
select is(pg_temp.card(:'alice')->>'remaining', '3', '剩下的名額扣掉待接受的');
update public.app_config set max_users = 4;
select is(pg_temp.card(:'alice')->>'show', 'false', '全站額滿收起');
select pg_temp.set_card(:'bob', 0, null, null);
select pg_temp.publish(:'bob') as b1 \gset
select is(pg_temp.card(:'bob')->>'show', 'false', '全站額滿時第一次也不出現');
select is(pg_temp.state(:'bob')->>'appearances', '0', '沒出現就不算次數');
update public.app_config set max_users = 100;
select is(pg_temp.card(:'bob')->>'started', 'first', '名額回來後照常');

-- 權限
select tests.login_as(:'alice');
select throws_ok($$update public.user_settings set invite_card = '{"schemaVersion":1,"appearances":0}'$$, '42501', null, 'App 不能直接改');
select tests.logout();
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok($$select public.invite_card()$$, '42501', null, '停用帳號不能呼叫');
select throws_ok($$select public.close_invite_card()$$, '42501', null, '停用帳號不能收起');
select tests.logout();
set local role anon;
select throws_ok($$select public.invite_card()$$, '42501', null, '沒登入不能呼叫');
reset role;

select * from finish();
rollback;
