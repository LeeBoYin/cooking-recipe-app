-- prompt_card、show_prompt_card、close_prompt_card（2-93）：安裝與通知小卡的出現與收起。時間用直接改資料列模擬
begin;
select plan(31);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset

create function pg_temp.card(p_user uuid, p_kind text, p_asked boolean default false) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_user);
  v := public.prompt_card(p_kind, p_asked);
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.shown(p_user uuid, p_kind text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform tests.login_as(p_user);
  v := public.show_prompt_card(p_kind);
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.close(p_user uuid, p_kind text, p_done boolean default false) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform public.close_prompt_card(p_kind, p_done);
  perform tests.logout();
end;
$$;
create function pg_temp.state(p_user uuid) returns jsonb language sql as
  $$ select prompt_cards from public.user_settings where user_id = p_user $$;
-- 直接改某一張卡片（shown／closed＝多久以前，null＝沒有）
create function pg_temp.set_card(p_user uuid, p_kind text, p_count int, p_shown interval, p_closed interval) returns void language sql as $$
  update public.user_settings set prompt_cards = prompt_cards || jsonb_build_object(p_kind, jsonb_strip_nulls(jsonb_build_object(
    'appearances', p_count, 'shownAt', now() - p_shown, 'closedAt', now() - p_closed)))
  where user_id = p_user;
$$;
-- 朋友回應我（p_ago＝多久以前）
create function pg_temp.activity(p_user uuid, p_actor uuid, p_ago interval, p_type text default 'friend_request') returns void language sql as $$
  delete from public.notifications where user_id = p_user;
  insert into public.notifications (user_id, type, actor_ids, updated_at) values (p_user, p_type, array[p_actor], now() - p_ago);
$$;

-- 通知小卡：朋友回應之後
select is(pg_temp.card(:'alice', 'push'), '{"show": false, "expired": false}'::jsonb, '沒有朋友回應過不出現');
insert into public.notifications (user_id, type, actor_ids, actor_count) values (:'alice', 'join_request', '{}', 0);
select is(pg_temp.card(:'alice', 'push')->>'show', 'false', '陌生人想加入不算朋友回應');
select pg_temp.activity(:'alice', :'bob', interval '4 days');
select is(pg_temp.card(:'alice', 'push')->>'show', 'false', '朋友 3 天前以上回應的不算');
select pg_temp.activity(:'alice', :'bob', interval '1 hour');
select is(pg_temp.card(:'alice', 'push')->>'show', 'true', '朋友剛回應就出現');
select ok(not pg_temp.state(:'alice') ? 'push', '還沒畫出來不算出現過');
select is(pg_temp.shown(:'alice', 'push'), true, '畫出來才開始算');
select is(pg_temp.shown(:'alice', 'push'), false, '同一次只算一次');
select is(pg_temp.state(:'alice')->'push'->>'appearances', '1', '出現一次');

-- 7 天沒按自己收起
select pg_temp.set_card(:'alice', 'push', 1, interval '8 days', null);
select is(pg_temp.card(:'alice', 'push', true), '{"show": false, "expired": true}'::jsonb, '滿 7 天自己收起');
select is((pg_temp.state(:'alice')->'push'->>'closedAt')::timestamptz, now() - interval '1 day', '收起時間是第 7 天');

-- 收起 30 天後、朋友又回應才再出現一次
select pg_temp.set_card(:'alice', 'push', 1, null, interval '29 days');
select is(pg_temp.card(:'alice', 'push', true)->>'show', 'false', '不到 30 天不出現');
select pg_temp.set_card(:'alice', 'push', 1, null, interval '31 days');
select is(pg_temp.card(:'alice', 'push', true)->>'show', 'true', '30 天後朋友回應再出現');
select is(pg_temp.shown(:'alice', 'push'), true, '第二次');
select pg_temp.close(:'alice', 'push');
select is(pg_temp.state(:'alice')->'push'->>'appearances', '2', '按掉後記兩次');
select pg_temp.set_card(:'alice', 'push', 2, null, interval '100 days');
select is(pg_temp.card(:'alice', 'push', true)->>'show', 'false', '最多兩次');
select is(pg_temp.shown(:'alice', 'push'), false, '兩次用完不能再開始');

-- 這支手機問過、帳號沒紀錄：當成剛收起
select pg_temp.activity(:'bob', :'alice', interval '1 hour');
select is(pg_temp.card(:'bob', 'push', true)->>'show', 'false', '這支手機問過就先不出現');
select is(pg_temp.state(:'bob')->'push'->>'appearances', '1', '記成提過一次');

-- 說明面板按「先不要」：沒顯示過也算一次；開好了之後不再出現
update public.user_settings set prompt_cards = '{"schemaVersion": 1}' where user_id = :'bob';
select pg_temp.close(:'bob', 'push');
select is(pg_temp.state(:'bob')->'push'->>'appearances', '1', '沒顯示過按掉算一次');
select pg_temp.close(:'bob', 'push', true);
select is(pg_temp.state(:'bob')->'push'->>'appearances', '2', '開好了記滿');

-- 安裝小卡：註冊滿 3 天、打開至少 3 次、最近 3 天有朋友回應
select is(pg_temp.card(:'alice', 'install')->>'show', 'false', '第一次打開不出現');
select is(pg_temp.state(:'alice')->>'opens', '1', '記一次打開');
select is(pg_temp.card(:'alice', 'install')->>'show', 'false', '30 分鐘內再打開');
select is(pg_temp.state(:'alice')->>'opens', '1', '30 分鐘內不重算');
update public.user_settings set prompt_cards = prompt_cards || jsonb_build_object('opens', 2, 'openedAt', now() - interval '1 hour') where user_id = :'alice';
select is(pg_temp.card(:'alice', 'install')->>'show', 'false', '打開 3 次但註冊不到 3 天');
-- created_at 由觸發器保護，測試裡先關掉才改得動
alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles set created_at = now() - interval '4 days' where user_id = :'alice';
alter table public.user_profiles enable trigger set_timestamps;
select is(pg_temp.card(:'alice', 'install')->>'show', 'true', '三個條件都到了');

-- 邀請朋友卡片在的時候不開始新的
update public.user_settings set invite_card = jsonb_build_object('schemaVersion', 1, 'appearances', 1, 'shownAt', now()) where user_id = :'alice';
select is(pg_temp.card(:'alice', 'install')->>'show', 'false', '邀請卡片在的時候不出現');

-- 系統給的通知不算朋友回應
update public.user_settings set invite_card = '{"schemaVersion": 1, "appearances": 0}' where user_id = :'alice';
delete from public.notifications where user_id = :'alice';
insert into public.notifications (user_id, type, actor_ids, alert_codes) values (:'alice', 'system_alert', '{}', array['cron_failed']);
select is(pg_temp.card(:'alice', 'install')->>'show', 'false', '系統通知不算');

-- 權限
select tests.login_as(:'alice');
select throws_ok($$ select public.prompt_card('other') $$, 'invalid_kind', '只收 install、push');
select throws_ok($$ update public.user_settings set prompt_cards = '{"schemaVersion": 1}' $$, '42501', null, 'App 不能直接改');
select tests.logout();
select ok(not has_function_privilege('anon', 'public.prompt_card(text, boolean)', 'execute'), '沒登入不能呼叫');

select * from finish();
rollback;
