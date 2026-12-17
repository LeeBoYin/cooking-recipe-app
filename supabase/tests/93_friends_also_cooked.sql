-- 2-64 朋友也做過、也想做：feed_page 的 cook.friends_cooked、cook_also_cooked_list、想做的同一道菜與「你」
-- alice 是看的人；bob 發卡片。carol、dave、erin、frank、ivy、jack 是 alice 的好友；gina 只是 bob 的好友；hank 被 alice 封鎖
begin;
select plan(47);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset
select tests.create_user('erin@zhusha.test') as erin \gset
select tests.create_user('frank@zhusha.test') as frank \gset
select tests.create_user('gina@zhusha.test') as gina \gset
select tests.create_user('hank@zhusha.test') as hank \gset
select tests.create_user('ivy@zhusha.test') as ivy \gset
select tests.create_user('jack@zhusha.test') as jack \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values
  (:'alice'::uuid, :'bob'::uuid), (:'alice'::uuid, :'carol'::uuid), (:'alice'::uuid, :'dave'::uuid),
  (:'alice'::uuid, :'erin'::uuid), (:'alice'::uuid, :'frank'::uuid), (:'alice'::uuid, :'hank'::uuid),
  (:'alice'::uuid, :'ivy'::uuid), (:'alice'::uuid, :'jack'::uuid),
  (:'bob'::uuid, :'gina'::uuid), (:'bob'::uuid, :'carol'::uuid)
) f(a, b);
insert into public.blocks (user_id, blocked_user_id) values (:'alice', :'hank');

create temp table dd as select row_number() over (order by id) as n, id from (select id from public.dishes order by id limit 6) x;
select id as d1 from dd where n = 1 \gset
select id as d2 from dd where n = 2 \gset
select id as d3 from dd where n = 3 \gset

select private.uuid_v7() as ua \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok');

-- 有給一道菜時，菜名就用字典的名稱（同一道菜看菜名，不看版本的 dish_id）
create function pg_temp.cook(
  p_user uuid, p_dish text, p_title text, p_visibility text default 'friends',
  p_on date default current_date, p_status text default 'published'
) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
    values (v_ver, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), p_on, p_visibility, p_status, case when p_status = 'published' then now() end);
  return v_cook;
end;
$$;
-- 以 p_viewer 的身分讀動態裡某一筆的 friends_cooked
create function pg_temp.fc(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.cook -> 'friends_cooked' into v from public.feed_page(null, null, 50) f where f.post_id = p_cook;
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.flist(p_viewer uuid, p_cook uuid, p_limit integer default 20, p_on date default null, p_id uuid default null)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.on_date desc, r.entry_id desc), '[]'::jsonb) into v
  from public.cook_also_cooked_list(p_cook, p_on, p_id, p_limit) r;
  perform tests.logout();
  return v;
end;
$$;

-- bob 的卡片：一道菜 d1；另一張 d3 沒人做；另一張用網址
select pg_temp.cook(:'bob', :'d1', '蒜頭雞湯') as card \gset
select pg_temp.cook(:'bob', :'d3', '沒人做的菜') as card_none \gset
select pg_temp.cook(:'bob', null, '網址的菜') as card_url \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'card_url', 'ancestor', :'ua');

select is(pg_temp.fc(:'alice', :'card'), 'null'::jsonb, '沒有朋友做過：沒有 friends_cooked');

-- carol 做過同一道菜
select pg_temp.cook(:'carol', :'d1', 'C 的雞湯', 'friends', current_date - 5) as c_carol \gset
select is((pg_temp.fc(:'alice', :'card') ->> 'count')::int, 1, '好友做過同一道菜：1 位');
select is(pg_temp.fc(:'alice', :'card') -> 'names', '["carol"]'::jsonb, '回名字');
select is(pg_temp.fc(:'alice', :'card') -> 'user_ids', to_jsonb(array[:'carol'::uuid]), '回頭像用的 user_id');

-- 不能漏出來：只有自己看得到、草稿、已刪除、不是好友、被封鎖、作者本人
select pg_temp.cook(:'dave', :'d1', 'D 的私人雞湯', 'private') as c_dave \gset
select pg_temp.cook(:'erin', :'d1', 'E 的草稿', 'private', current_date, 'draft') as c_erin \gset
select pg_temp.cook(:'frank', :'d1', 'F 刪掉的') as c_frank \gset
update public.cooks set deleted_at = now() where id = :'c_frank';
select pg_temp.cook(:'gina', :'d1', 'G 的雞湯') as c_gina \gset
select pg_temp.cook(:'hank', :'d1', 'H 的雞湯') as c_hank \gset
select pg_temp.cook(:'bob', :'d1', 'B 的另一筆') as c_bob2 \gset
select is((pg_temp.fc(:'alice', :'card') ->> 'count')::int, 1, '私人、草稿、刪除、非好友、封鎖、作者本人都不算');
select is(pg_temp.fc(:'alice', :'card') -> 'names', '["carol"]'::jsonb, '名字也沒有漏');

-- 人數多：最近的兩位名字、最多三位頭像
select pg_temp.cook(:'dave', :'d1', 'D 的公開雞湯', 'friends', current_date - 4) as c_dave2 \gset
select pg_temp.cook(:'ivy', :'d1', 'I 的雞湯', 'friends', current_date - 3) as c_ivy \gset
select pg_temp.cook(:'jack', :'d1', 'J 的雞湯', 'friends', current_date - 1) as c_jack \gset
select pg_temp.cook(:'jack', :'d1', 'J 的雞湯 2', 'friends', current_date - 2) as c_jack2 \gset
select is((pg_temp.fc(:'alice', :'card') ->> 'count')::int, 4, '一位朋友做多筆只算一位');
select is(pg_temp.fc(:'alice', :'card') -> 'names', '["jack","ivy"]'::jsonb, '名字最多 2 個，最近的在前');
select is(jsonb_array_length(pg_temp.fc(:'alice', :'card') -> 'user_ids'), 3, '頭像最多 3 位');

-- 同一個網址
select pg_temp.cook(:'carol', null, 'C 的網址菜') as c_url \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_url', 'ancestor', :'ua');
select is((pg_temp.fc(:'alice', :'card_url') ->> 'count')::int, 1, '同一個網址也對得到');
select is(pg_temp.fc(:'alice', :'card_none'), 'null'::jsonb, '不同的菜沒有');

-- 接著做：card_cont 是 bob 接著 carol 的 c_carol 做的；carol 是來源，這行不列
select pg_temp.cook(:'bob', :'d1', '接著 C 做的') as card_cont \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'card_cont', 'continue', :'c_carol');
select is(pg_temp.fc(:'alice', :'card_cont') -> 'names', '["jack","ivy"]'::jsonb, '來源作者不列');
select is((pg_temp.fc(:'alice', :'card_cont') ->> 'count')::int, 3, '來源作者不算人數');

-- 自己的卡片、看不到的人
select pg_temp.cook(:'alice', :'d1', 'A 自己的', 'friends', current_date - 30) as c_alice \gset
select is(pg_temp.fc(:'alice', :'c_alice'), 'null'::jsonb, '自己的卡片沒有');
-- carol 的卡片：不列她自己
select is(pg_temp.fc(:'alice', :'c_carol') -> 'names' @> '["carol"]'::jsonb, false, '卡片作者不列在自己的卡片上');

-- 看不到的卡片：名單回零列
select is(pg_temp.flist(:'hank', :'card'), '[]'::jsonb, '看不到那張卡片：名單是空的');

-- 名單：好友的每一筆、加上我自己的，新的在前；沒有漏出私人的
select pg_temp.cook(:'alice', :'d1', '我的雞湯', 'private', current_date - 10) as a_d1 \gset
select is(jsonb_array_length(pg_temp.flist(:'alice', :'card')), 7, '名單：好友 5 筆（carol、dave、ivy、jack 兩筆）加我 2 筆');
select is((pg_temp.flist(:'alice', :'card') -> 0 ->> 'entry_id'), :'c_jack', '新的在前');
select is((pg_temp.flist(:'alice', :'card') -> 0 ->> 'who'), 'friend', '好友的列 who 是 friend');
select is((pg_temp.flist(:'alice', :'card') -> 6 ->> 'who'), 'you', '我的列 who 是 you');
select is((pg_temp.flist(:'alice', :'card') -> 6 ->> 'display_name'), null, '我自己的列不回名字');
select is(
  (select count(*)::int from jsonb_array_elements(pg_temp.flist(:'alice', :'card')) e where e ->> 'entry_id' in (:'c_dave', :'c_erin', :'c_frank', :'c_gina', :'c_hank', :'c_bob2')),
  0, '名單沒有私人、草稿、刪除、非好友、封鎖、作者本人的紀錄');
select is(jsonb_array_length(pg_temp.flist(:'alice', :'card', 2)), 2, '分頁：一頁兩筆');
select is((pg_temp.flist(:'alice', :'card', 2) -> 0 ->> 'has_more')::boolean, true, '還有下一頁');

-- 想做卡：同一道菜也算；只算已分享的；加上「你」
select private.uuid_v7() as w_bob \gset
select private.uuid_v7() as w_carol \gset
select private.uuid_v7() as w_dave \gset
select private.uuid_v7() as w_alice \gset
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed, created_at) values
  (:'w_bob', :'bob', (select name from public.dishes where id = :'d2'), :'d2', true, now() - interval '5 hours'),
  (:'w_carol', :'carol', (select name from public.dishes where id = :'d2'), :'d2', true, now() - interval '4 hours'),
  (:'w_dave', :'dave', (select name from public.dishes where id = :'d2'), :'d2', false, now() - interval '3 hours');
create function pg_temp.wf(p_viewer uuid, p_wish uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.wish into v from public.feed_page(null, null, 50) f where f.post_id = p_wish;
  perform tests.logout();
  return v;
end;
$$;
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'also_count')::int, 1, '同一道菜的想做：已分享的 carol 算，私藏的 dave 不算');
select is(pg_temp.wf(:'alice', :'w_bob') -> 'also_names', '["carol"]'::jsonb, '回名字，沒有私藏的 dave');
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'you_also')::boolean, false, '我還沒有：沒有「你」');

insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (:'w_alice', :'alice', (select name from public.dishes where id = :'d2'), :'d2', false);
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'you_also')::boolean, true, '我有同一道菜的想做（私藏也算自己的）：你也想做');
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'already_mine')::boolean, false, '「我也想做」按鈕的判斷不變：同一道菜網址不同仍可收');

-- 做過：朋友做過同一道菜的紀錄、我做過同一道菜
select pg_temp.cook(:'jack', :'d2', 'J 的薑母鴨') as c_j2 \gset
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'cooked_count')::int, 1, '朋友做過同一道菜算「做過」');
select pg_temp.cook(:'alice', :'d2', '我的薑母鴨') as c_a2 \gset
select is(
  (pg_temp.wf(:'alice', :'w_bob') ->> 'you_cooked')::boolean and not (pg_temp.wf(:'alice', :'w_bob') ->> 'you_also')::boolean,
  true, '我做過：算在「做過」，不再算「也想做」');
-- 自己的想做卡不加「你」
select is((pg_temp.wf(:'bob', :'w_bob') ->> 'you_also')::boolean, false, '作者看自己的想做卡：沒有「你」');

-- 名單面板和卡片上的人一致；被封鎖的人、私藏的想做不會出現
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (private.uuid_v7(), :'hank', (select name from public.dishes where id = :'d2'), :'d2', true);
select tests.login_as(:'alice');
select is((select array_agg(display_name order by display_name) from public.wish_companions(:'w_bob') where kind = 'also'), array['carol']::text[],
  '名單：「也想做」只有 carol（jack 做過、dave 私藏、hank 被封鎖）');
select is((select count(*)::int from public.wish_companions(:'w_bob') where display_name in ('dave', 'hank')), 0, '名單沒有私藏的 dave 與被封鎖的 hank');
select is((select cook_id from public.wish_companions(:'w_bob') where display_name = 'jack'), :'c_j2', '做過的人點得進他那一筆紀錄');
select tests.logout();

-- 想做是從誰的紀錄收來的，那個人不列在「也想做」「做過」（卡片上已經寫了）
select id as d4 from dd where n = 4 \gset
select pg_temp.cook(:'alice', :'d4', 'A 的烘蛋') as s_alice \gset
select pg_temp.cook(:'carol', :'d4', 'C 的烘蛋') as s_carol \gset
select private.uuid_v7() as w_from_a \gset
select private.uuid_v7() as w_from_c \gset
select private.uuid_v7() as w_mine \gset
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed, source_cook_id) values
  (:'w_from_a', :'bob', (select name from public.dishes where id = :'d4'), :'d4', true, :'s_alice'),
  (:'w_from_c', :'bob', (select name from public.dishes where id = :'d4'), :'d4', true, :'s_carol'),
  (:'w_mine', :'alice', (select name from public.dishes where id = :'d4'), :'d4', false, :'s_carol');
-- 來源作者自己也有同一道菜的想做：不會從「做過」掉到「也想做」
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values
  (private.uuid_v7(), :'carol', (select name from public.dishes where id = :'d4'), :'d4', true);

select is((pg_temp.wf(:'alice', :'w_from_a') ->> 'you_cooked')::boolean, false, '想做我的菜：不寫「你也做過」');
select is((pg_temp.wf(:'alice', :'w_from_a') ->> 'you_also')::boolean, false, '想做我的菜：我有同一道菜的想做，也不寫「你也想做」');
select is(pg_temp.wf(:'alice', :'w_from_a') -> 'cooked_names', '["carol"]'::jsonb, '想做我的菜：別的朋友做過照樣列');
select is((pg_temp.wf(:'alice', :'w_from_c') ->> 'cooked_count')::int, 0, '想做 carol 的菜：carol 不算「做過」');
select is((pg_temp.wf(:'alice', :'w_from_c') ->> 'also_count')::int, 0, '想做 carol 的菜：carol 也不會掉到「也想做」');
select is((pg_temp.wf(:'alice', :'w_from_c') ->> 'you_cooked')::boolean, true, '想做 carol 的菜：我做過照樣寫「你」');
select is((pg_temp.wf(:'alice', :'w_bob') ->> 'you_cooked')::boolean, true, '沒有來源紀錄的想做不受影響');

select tests.login_as(:'alice');
select is((select count(*)::int from public.wish_companions(:'w_from_c') where display_name = 'carol'), 0, '名單面板同樣不列來源作者');
select is((select cooked_count from public.wish_list_social(array[:'w_mine'::uuid])), 0, '想做頁的清單同樣不列來源作者');
select tests.logout();

-- 朋友的來源看不到或已刪除：卡片上沒有寫是誰的，照一般規則列
select pg_temp.cook(:'carol', :'d4', 'C 的另一筆烘蛋') as s_carol2 \gset
update public.cooks set visibility = 'private' where id = :'s_carol';
select is(pg_temp.wf(:'alice', :'w_from_c') -> 'cooked_names', '["carol"]'::jsonb, '來源紀錄看不到：carol 照列');
update public.cooks set visibility = 'friends', deleted_at = now() where id = :'s_carol';
select is(pg_temp.wf(:'alice', :'w_from_c') -> 'cooked_names', '["carol"]'::jsonb, '來源紀錄已刪除：carol 照列');
select pg_temp.cook(:'alice', :'d4', 'A 的另一筆烘蛋') as s_alice2 \gset
update public.cooks set deleted_at = now() where id = :'s_alice';
select is((pg_temp.wf(:'alice', :'w_from_a') ->> 'you_cooked')::boolean, false, '我的來源紀錄已刪除：標題還寫「你的」，一樣不寫「你也做過」');

select * from finish();
rollback;
