-- 2-156 好友還少的人更容易找到朋友：可能認識的人的門檻，和動態的推薦小卡
-- hub 認識很多人；a 只有 hub 一位好友；c1～c5 是 hub 的好友
begin;
select plan(54);

select tests.create_user('hub@zhusha.test') as hub \gset
select tests.create_user('a@zhusha.test') as a \gset
create temp table c as select g, tests.create_user('c' || g || '@zhusha.test') as id from generate_series(1, 5) g;
grant select on c to public;
select id as c1 from c where g = 1 \gset
select id as c2 from c where g = 2 \gset
select id as c3 from c where g = 3 \gset
select id as c4 from c where g = 4 \gset
select id as c5 from c where g = 5 \gset
-- c5 最晚加入（set_timestamps 會擋掉改 created_at，先關掉）
alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles p set created_at = now() - (10 - c.g) * interval '1 day' from c where p.user_id = c.id;
alter table public.user_profiles enable trigger set_timestamps;

create function pg_temp.befriend(p_x uuid, p_y uuid) returns void language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(p_x, p_y), greatest(p_x, p_y), 'accepted', p_x, 'invite', now());
$$;
create function pg_temp.suggested(p_user uuid) returns uuid[] language plpgsql as $$
declare v uuid[];
begin
  perform tests.login_as(p_user);
  v := (select coalesce(array_agg(s.user_id), '{}') from public.friend_suggestions() s);
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.card(p_user uuid) returns uuid[] language plpgsql as $$
declare v uuid[];
begin
  perform tests.login_as(p_user);
  v := (select coalesce(array_agg(s.user_id), '{}') from public.suggestion_card() s);
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.show(p_user uuid) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform tests.login_as(p_user);
  v := public.show_suggestion_card();
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.close(p_user uuid) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform public.close_suggestion_card();
  perform tests.logout();
end;
$$;
-- 直接改狀態（shown／closed＝多久以前，null＝沒有）
create function pg_temp.set_card(p_user uuid, p_count int, p_shown interval, p_closed interval) returns void language sql as $$
  update public.user_settings set suggestion_card = jsonb_strip_nulls(jsonb_build_object(
    'schemaVersion', 1, 'appearances', p_count, 'shownAt', now() - p_shown, 'closedAt', now() - p_closed))
  where user_id = p_user;
$$;
create function pg_temp.state(p_user uuid) returns jsonb language sql as
  $$ select suggestion_card from public.user_settings where user_id = p_user $$;

select is(pg_temp.suggested(:'a'), '{}'::uuid[], '沒有好友的人沒有候選');
select is(pg_temp.card(:'a'), '{}'::uuid[], '也沒有小卡');
select pg_temp.befriend(:'hub', :'a');
select pg_temp.befriend(:'hub', id) from c;

---------------------------------------------------------------------------
-- 門檻
---------------------------------------------------------------------------
select is(pg_temp.suggested(:'a'), array[:'c5', :'c4', :'c3', :'c2', :'c1']::uuid[], '只有 1 位好友：列出那位好友的朋友，新加入的在前');
select tests.login_as(:'a');
select is((select mutual_names from public.friend_suggestions() where user_id = :'c1'), array['hub'], '寫出是誰的朋友');
select tests.logout();
select is(pg_temp.suggested(:'hub'), '{}'::uuid[], '都已經是好友的人沒有候選');

-- 共同好友多的還是在前
select pg_temp.befriend(:'a', :'c1');
select pg_temp.befriend(:'c1', :'c2');
select is((pg_temp.suggested(:'a'))[1], :'c2'::uuid, '有 2 位共同好友的排最前面');

-- 各種排除對 1 位共同好友一樣有效
update public.user_settings set suggest_me = false where user_id = :'c3';
select ok(not :'c3' = any (pg_temp.suggested(:'a')), '對方關掉「讓朋友的朋友找到我」：不列');
update public.user_settings set suggest_me = true where user_id = :'c3';
insert into public.blocks (user_id, blocked_user_id) values (:'c3', :'a');
select ok(not :'c3' = any (pg_temp.suggested(:'a')), '封鎖我的人不列');
delete from public.blocks;
select tests.login_as(:'a');
select public.dismiss_friend_suggestion(:'c3');
select tests.logout();
select ok(not :'c3' = any (pg_temp.suggested(:'a')), '按過「不認識」的不列');
select ok(:'a' = any (pg_temp.suggested(:'c3')), '按「不認識」不影響對方');
delete from public.friend_suggestion_dismissals;
update public.user_settings set show_suggestions = false where user_id = :'a';
select is(pg_temp.suggested(:'a'), '{}'::uuid[], '自己關掉「顯示可能認識的人給我」：清單是空的');
select is(pg_temp.card(:'a'), '{}'::uuid[], '小卡也不出現');
update public.user_settings set show_suggestions = true where user_id = :'a';

-- 4 位還是放寬，滿 5 位回到 2 位共同好友
select pg_temp.befriend(:'a', tests.create_user('n1@zhusha.test'));
select pg_temp.befriend(:'a', tests.create_user('n2@zhusha.test'));
select ok(:'c5' = any (pg_temp.suggested(:'a')), '4 位好友：1 位共同好友還會列');
select tests.create_user('n3@zhusha.test') as n3 \gset
select pg_temp.befriend(:'a', :'n3');
select is(pg_temp.suggested(:'a'), array[:'c2']::uuid[], '滿 5 位：只列 2 位共同好友的');
select is(pg_temp.card(:'a'), '{}'::uuid[], '滿 5 位：沒有小卡，就算還有人可以推薦');
update public.user_profiles set status = 'suspended' where user_id = :'n3';
select ok(:'c5' = any (pg_temp.suggested(:'a')), '停用的好友不算進 5 位');

---------------------------------------------------------------------------
-- 動態的小卡
---------------------------------------------------------------------------
select is(pg_temp.card(:'a'), array[:'c2', :'c5', :'c4']::uuid[], '最多 3 位，順序和清單相同');
-- 動態第一頁已經有歡迎卡片的人不重複列
select private.create_welcome_post(:'c5', :'hub');
select ok(not :'c5' = any (pg_temp.card(:'a')), '動態有 c5 的歡迎卡片：小卡不列 c5');
select is(cardinality(pg_temp.card(:'a')), 3, '下一位補上，還是 3 位');
select is((pg_temp.card(:'a'))[1:2], array[:'c2', :'c4']::uuid[], '其他人的順序不變');
select ok(:'c5' = any (pg_temp.suggested(:'a')), '「可能認識的人」的清單照樣有 c5');
-- 後來又有 20 則：歡迎卡片沉到第二頁
create temp table later on commit drop as select tests.create_user('later' || g || '@zhusha.test') as id from generate_series(1, 20) g;
select count(private.create_welcome_post(l.id, :'hub')) from later l;
update public.posts p set published_at = now() + interval '1 minute' from later l where p.id = l.id;
select is(pg_temp.card(:'a'), array[:'c2', :'c5', :'c4']::uuid[], '歡迎卡片不在第一頁：小卡又可以列');
delete from public.posts p using later l where p.id = l.id;
delete from public.posts where id = :'c5';
select is(pg_temp.card(:'a'), array[:'c2', :'c5', :'c4']::uuid[], '歡迎卡片拿掉之後照舊');
select is(pg_temp.state(:'a')->>'appearances', '0', '只是讀取不算出現');
select is(pg_temp.show(:'a'), true, '畫出來：開始第一次');
select is(pg_temp.show(:'a'), false, '還在顯示時不重算');
select is(pg_temp.state(:'a')->>'appearances', '1', '算一次');
select is(cardinality(pg_temp.card(:'a')), 3, '7 天內還在');
select pg_temp.close(:'a');
select is(pg_temp.card(:'a'), '{}'::uuid[], '收起之後不出現');
select isnt(pg_temp.suggested(:'a'), '{}'::uuid[], '「加好友」頁的清單照常');
select pg_temp.set_card(:'a', 1, null, interval '29 days');
select is(pg_temp.card(:'a'), '{}'::uuid[], '收起不到 30 天');
select pg_temp.set_card(:'a', 1, null, interval '31 days');
select is(cardinality(pg_temp.card(:'a')), 3, '收起滿 30 天再出現');
select pg_temp.set_card(:'a', 1, interval '8 days', null);
select is(pg_temp.card(:'a'), '{}'::uuid[], '出現滿 7 天自己收起');
select pg_temp.set_card(:'a', 1, interval '38 days', null);
select is(cardinality(pg_temp.card(:'a')), 3, '從第 7 天起算滿 30 天再出現');
select is(pg_temp.show(:'a'), true, '第二次');
select is(pg_temp.state(:'a')->>'appearances', '2', '次數加一');
select pg_temp.set_card(:'a', 3, null, interval '100 days');
select is(pg_temp.card(:'a'), '{}'::uuid[], '最多 3 次');

---------------------------------------------------------------------------
-- 「我和朋友」的紅點
---------------------------------------------------------------------------
create function pg_temp.fresh(p_user uuid) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform tests.login_as(p_user);
  v := public.has_new_suggestions();
  perform tests.logout();
  return v;
end;
$$;
select is(pg_temp.fresh(:'a'), true, '還沒看過、有人可以列：亮');
select is(pg_temp.fresh(:'hub'), false, '沒有人可以列：不亮');
select tests.login_as(:'a');
select public.mark_suggestions_seen();
select tests.logout();
select is(pg_temp.fresh(:'a'), false, '看過就熄，沒加也不再亮');
select tests.login_as(:'a');
select public.dismiss_friend_suggestion(:'c2');
select tests.logout();
select is(pg_temp.fresh(:'a'), false, '前面的人拿掉、後面的人遞補：不算新的');
-- 新朋友加入 hub 的圈子（測試在同一個交易裡，now() 不會動：把看過的時間往前移）
update public.user_settings set suggestions_seen_at = now() - interval '1 hour' where user_id = :'a';
update public.friendships set accepted_at = now() - interval '1 day';
select is(pg_temp.fresh(:'a'), false, '都是看過之前就認識的');
select tests.create_user('late@zhusha.test') as late \gset
alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles set created_at = now() + interval '1 minute' where user_id = :'late';
alter table public.user_profiles enable trigger set_timestamps;
select pg_temp.befriend(:'hub', :'late');
select is(pg_temp.fresh(:'a'), true, '看過之後多了新的人：再亮');
update public.user_settings set show_suggestions = false where user_id = :'a';
select is(pg_temp.fresh(:'a'), false, '自己關掉「顯示可能認識的人給我」：不亮');
update public.user_settings set show_suggestions = true where user_id = :'a';
update public.user_profiles set status = 'active' where user_id = :'n3';
select is(pg_temp.fresh(:'a'), false, '好友滿 5 位：不亮');

select tests.login_as(:'a');
---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select throws_ok($$update public.user_settings set suggestion_card = '{"schemaVersion":1,"appearances":0}'$$, '42501', null, 'App 不能直接改狀態');
select throws_ok($$update public.user_settings set suggestions_seen_at = now()$$, '42501', null, 'App 不能直接改看過的時間');
select tests.logout();
update public.user_profiles set status = 'suspended' where user_id = :'a';
select tests.login_as(:'a');
select throws_ok($$select * from public.suggestion_card()$$, '42501', null, '停用帳號不能讀');
select throws_ok($$select public.show_suggestion_card()$$, '42501', null, '停用帳號不能記');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.suggestion_card()$$, '42501', null, '沒登入不能讀');
select throws_ok($$select public.show_suggestion_card()$$, '42501', null, '沒登入不能記');
select throws_ok($$select public.close_suggestion_card()$$, '42501', null, '沒登入不能收起');
select throws_ok($$select public.has_new_suggestions()$$, '42501', null, '沒登入不能問紅點');
select throws_ok($$select public.mark_suggestions_seen()$$, '42501', null, '沒登入不能記看過');
reset role;

select * from finish();
rollback;
