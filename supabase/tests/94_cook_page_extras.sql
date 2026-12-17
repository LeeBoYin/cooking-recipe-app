-- 2-73 cook_page_extras：一筆紀錄頁的來源、用了、歷程、接著誰做、作者名字、我也想做／做過，一次讀完；可見範圍照 RLS
-- alice 是看的人，和 bob 是好友；carol 是 bob 的好友、不是 alice 的好友；dave 誰都不是
begin;
select plan(29);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values (:'alice'::uuid, :'bob'::uuid), (:'bob'::uuid, :'carol'::uuid)) f(a, b);

create temp table dd as select row_number() over (order by id) as n, id from (select id from public.dishes order by id limit 3) x;
select id as d1 from dd where n = 1 \gset
select id as d2 from dd where n = 2 \gset

select private.uuid_v7() as ua \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok', null);

create function pg_temp.cook(
  p_user uuid, p_title text, p_visibility text default 'friends', p_dish text default null, p_on date default current_date
) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
    values (v_ver, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), p_on, p_visibility, 'published', now());
  return v_cook;
end;
$$;
-- 以 p_viewer 的身分呼叫 cook_page_extras
create function pg_temp.extras(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  v := public.cook_page_extras(p_cook);
  perform tests.logout();
  return v;
end;
$$;

-- 以 p_viewer 的身分執行一段回傳 jsonb 的 SQL
create function pg_temp.as_user(p_viewer uuid, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  execute p_sql into v;
  perform tests.logout();
  return v;
end;
$$;

-- carol 的紅燒肉（alice 看不到）、bob 接著做；bob 自己的蔥油餅（alice 看得到）、bob 另一筆接著它做
select pg_temp.cook(:'carol', '紅燒肉') as src_carol \gset
select pg_temp.cook(:'bob', '我的紅燒肉') as cont_carol \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cont_carol', 'continue', :'src_carol');
select pg_temp.cook(:'bob', '蔥油餅', 'friends', :'d1', current_date - 5) as src_bob \gset
select pg_temp.cook(:'bob', '我的蔥油餅', 'friends', :'d1', current_date - 1) as cont_bob \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cont_bob', 'continue', :'src_bob');
select pg_temp.cook(:'bob', '單純的一筆', 'friends', :'d2') as plain \gset
select pg_temp.cook(:'bob', '只有自己', 'private') as priv \gset

-- 接著做、收下的來源
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'visible', 'true', '接著 bob 自己的紀錄：看得到來源');
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'title', (select name from public.dishes where id = :'d1'), '帶來源的菜名');
select is(
  pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'author_name',
  (select display_name from public.user_identities where user_id = :'bob'),
  '帶來源作者的名字');
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'kind', 'continue', '種類是 continue');
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'source_cook_id', :'src_bob', '來源的紀錄 ID');

-- 看不到的來源：不漏菜名、作者與名字
select is(pg_temp.extras(:'alice', :'cont_carol') -> 'origin' ->> 'visible', 'false', '接著 alice 看不到的來源：visible 是 false');
select is(pg_temp.extras(:'alice', :'cont_carol') -> 'origin' -> 'title', 'null'::jsonb, '看不到的來源沒有菜名');
select is(pg_temp.extras(:'alice', :'cont_carol') -> 'origin' -> 'author_name', 'null'::jsonb, '看不到的來源沒有作者名字');
select is(pg_temp.extras(:'alice', :'cont_carol') -> 'origin' -> 'author_id', 'null'::jsonb, '看不到的來源沒有作者');
select is(pg_temp.extras(:'bob', :'cont_carol') -> 'origin' ->> 'title', '紅燒肉', '作者 bob 自己看得到 carol 的來源');

-- 來源被刪除：看的人看不到菜名
update public.cooks set deleted_at = now() where id = :'src_bob';
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' ->> 'visible', 'false', '來源已刪除：visible 是 false');
select is(pg_temp.extras(:'alice', :'cont_bob') -> 'origin' -> 'title', 'null'::jsonb, '來源已刪除：沒有菜名');
update public.cooks set deleted_at = null where id = :'src_bob';

select is(pg_temp.extras(:'alice', :'plain') -> 'origin', 'null'::jsonb, '沒有來源的紀錄 origin 是 null');

-- 看不到的紀錄回 null（只有自己、不是好友、不存在）
select is(pg_temp.extras(:'alice', :'priv'), null, '只有自己看得到的紀錄回 null');
select is(pg_temp.extras(:'dave', :'plain'), null, '不是好友回 null');
select is(pg_temp.extras(:'alice', private.uuid_v7()), null, '不存在的紀錄回 null');

-- 作者與版本
select is(pg_temp.extras(:'alice', :'plain') ->> 'author_id', :'bob', '帶紀錄作者的 ID');
select is(pg_temp.extras(:'alice', :'plain') ->> 'version_id', (select version_id::text from public.cooks where id = :'plain'), '帶版本 ID');

-- 作者名字
select is(
  pg_temp.extras(:'alice', :'plain') ->> 'author_name',
  (select display_name from public.user_identities where user_id = :'bob'),
  '帶紀錄作者的名字');

-- 用了與歷程：和原本各自讀的函式一致
select pg_temp.cook(:'bob', '用了蔥油餅的一筆', 'friends', null, current_date) as usr \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'usr', 'uses', :'src_bob');
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'usr', 'ancestor', :'ua');
select is(
  pg_temp.extras(:'alice', :'usr') -> 'uses',
  pg_temp.as_user(:'alice', 'select coalesce(jsonb_agg(to_jsonb(u)), ''[]''::jsonb) from public.cook_uses(''' || :'usr' || ''') u'),
  'uses 和 cook_uses 一致');
select is(jsonb_array_length(pg_temp.extras(:'alice', :'usr') -> 'uses'), 1, '用了一筆');
select is(
  (select jsonb_agg(h ->> 'cook_id' order by ord) from jsonb_array_elements(pg_temp.extras(:'alice', :'cont_bob') -> 'history') with ordinality t(h, ord)),
  pg_temp.as_user(:'alice', 'select jsonb_agg(h.cook_id order by h.cooked_on desc, h.published_at desc, h.cook_id desc) from public.version_history((select version_id from public.cooks where id = ''' || :'cont_bob' || ''')) h'),
  'history 和 version_history 一致');
select is(jsonb_array_length(pg_temp.extras(:'alice', :'cont_carol') -> 'history'), 1, '看得到的歷程只有這一筆');

-- 參考連結：祖先跟著來源列；用了的那一列沒有祖先
select is(
  (select s -> 'ancestors' ->> 'url' from jsonb_array_elements(pg_temp.extras(:'alice', :'usr') -> 'sources') s where s ->> 'kind' = 'ancestor'),
  'https://t.example/a', 'sources 帶祖先');
select is(
  (select s -> 'ancestors' from jsonb_array_elements(pg_temp.extras(:'alice', :'usr') -> 'sources') s where s ->> 'kind' = 'uses'),
  'null'::jsonb, '用了的那一列 ancestors 是 null');

-- 我也想做、我做過同一道菜
insert into public.wishes (id, user_id, title, dish_id) values (private.uuid_v7(), :'alice', (select name from public.dishes where id = :'d2'), :'d2');
select is(pg_temp.extras(:'alice', :'plain') -> 'my_wish' ->> 'relation', 'same_name', '我有對得到的想做');
select pg_temp.cook(:'alice', '我的蔥油餅', 'friends', :'d1', current_date - 20) as a_d1 \gset
select is(pg_temp.extras(:'alice', :'src_bob') -> 'my_cooked' ->> 'last_id', :'a_d1', '我做過同一道菜');
select is(pg_temp.extras(:'alice', :'src_bob') -> 'my_wish', 'null'::jsonb, '沒有對得到的想做是 null');

-- 只有登入的人能呼叫
select ok(not has_function_privilege('anon', 'public.cook_page_extras(uuid)', 'execute'), 'anon 不能呼叫');

select * from finish();
rollback;
