-- 2-97 同一道菜先看來源，再看菜名（02 C〈同一道菜怎麼判斷〉）：private.match_items、match_pairs 與用到它的畫面
-- a、b、c 互為朋友
begin;
select plan(41);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'a'::uuid, :'b'::uuid), (:'a'::uuid, :'c'::uuid), (:'b'::uuid, :'c'::uuid)) v(x, y);

select private.uuid_v7() as ua \gset
select private.uuid_v7() as ub \gset
select private.uuid_v7() as uc \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok'),
  (:'ub', 'web:t.example/b', 'https://t.example/b', 'article', 't.example', 'ok'),
  (:'uc', 'web:t.example/c', 'https://t.example/c', 'article', 't.example', 'ok');

-- 走真的函式建想做與紀錄，一道菜（dish_id）照平常的規則比對
create function pg_temp.wish(p_user uuid, p_title text, p_ancestor uuid default null, p_cook uuid default null, p_wish uuid default null)
returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7();
begin
  perform tests.login_as(p_user);
  perform public.add_wish(v, p_title, p_ancestor_id => p_ancestor, p_source_cook_id => p_cook, p_source_wish_id => p_wish, p_shared => true);
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.cook(
  p_user uuid, p_title text, p_ancestor uuid default null, p_continue uuid default null, p_version uuid default null, p_wish uuid default null
) returns uuid language plpgsql as $$
declare
  v uuid := private.uuid_v7();
  v_ver uuid := coalesce(p_version, private.uuid_v7());
begin
  if p_version is null then
    insert into public.versions (id, user_id, venue_user_id, dish_id, dish_matched_by)
    select v_ver, p_user, p_user, d.id, case when d.id is not null then 'suffix' end
    from (select coalesce(private.match_dish(p_title), private.match_dish_suffix(p_title)) as id) d;
  end if;
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, wish_id)
    values (v, p_user, v_ver, p_title, current_date, 'friends', 'draft', p_wish);
  if p_ancestor is not null then insert into public.cook_sources (cook_id, kind, ancestor_id) values (v, 'ancestor', p_ancestor); end if;
  if p_continue is not null then insert into public.cook_sources (cook_id, kind, source_cook_id) values (v, 'continue', p_continue); end if;
  update public.cooks set status = 'published', published_at = now() where id = v;
  return v;
end;
$$;
-- 兩筆是不是同一道：source（來源相同）、name（菜名或字典）、no
create function pg_temp.cmp(p_x uuid, p_y uuid) returns text language sql as $$
  select coalesce((
    select case when p.by_source then 'source' else 'name' end
    from private.match_pairs(array(select m from private.match_items m where p_x in (m.cook_id, m.wish_id))) p
    where p_y in (p.other_cook_id, p.other_wish_id)), 'no')
$$;

---------------------------------------------------------------------------
-- 四步規則
---------------------------------------------------------------------------
-- 截圖的情況：結尾對到同一道字典菜，網址不同
select pg_temp.wish(:'a', '七味粉日式蒸蛋', :'ua') as w_spicy \gset
select pg_temp.wish(:'b', '茶碗蒸', :'ub') as w_b \gset
select is((select dish_id from public.wishes where id = :'w_spicy'), (select dish_id from public.wishes where id = :'w_b'), '前提：字典對到同一道菜');
select is(pg_temp.cmp(:'w_spicy', :'w_b'), 'no', '網址不同、菜名不同：不同道');
select pg_temp.wish(:'c', '茶碗蒸') as w_c \gset
select is(pg_temp.cmp(:'w_spicy', :'w_c'), 'no', '一邊沒有來源，結尾對到不算');
select is(pg_temp.cmp(:'w_b', :'w_c'), 'name', '菜名一模一樣');
select pg_temp.wish(:'c', '日式蒸蛋') as w_alias \gset
select is(pg_temp.cmp(:'w_b', :'w_alias'), 'name', '至少一邊沒有來源：名稱和別名算同一道');
select pg_temp.wish(:'c', '日式蒸蛋', :'uc') as w_alias2 \gset
select is(pg_temp.cmp(:'w_b', :'w_alias2'), 'no', '兩邊來源不同：別名不能推翻');
select pg_temp.wish(:'c', ' 茶碗 蒸！', :'uc') as w_same \gset
select is(pg_temp.cmp(:'w_b', :'w_same'), 'name', '來源不同但菜名一樣（不看空白與標點）：同一道');
select pg_temp.wish(:'c', '完全不同的名字', :'ua') as w_url \gset
select is(pg_temp.cmp(:'w_spicy', :'w_url'), 'source', '同一個網址：菜名不同也是同一道');
select is(pg_temp.cmp(pg_temp.wish(:'a', '🍳'), pg_temp.wish(:'b', '🍲')), 'no', '只有符號的菜名不會互相對到');
select is(pg_temp.cmp(pg_temp.cook(:'a', '阿嬤的紅燒肉'), pg_temp.cook(:'b', '紅燒肉')), 'no', '都沒有來源，結尾對到不算');

---------------------------------------------------------------------------
-- 追來源
---------------------------------------------------------------------------
-- 我的菜字典沒有、沒有網址；朋友收進想做、另一位從那則想做再收
select pg_temp.cook(:'a', '阿傑亂煮一通') as c_mine \gset
select pg_temp.wish(:'b', '阿傑那道', null, :'c_mine') as w1 \gset
select pg_temp.wish(:'c', '好吃的', null, null, :'w1') as w2 \gset
select is((select dish_id from public.wishes where id = :'w1'), null, '前提：字典沒對到');
select is(pg_temp.cmp(:'c_mine', :'w1'), 'source', '從我的紀錄收進來的');
select is(pg_temp.cmp(:'c_mine', :'w2'), 'source', '隔一層的想做也追得到');
select pg_temp.cook(:'c', '我也煮了', null, null, null, :'w2') as c_from_wish \gset
select is(pg_temp.cmp(:'c_mine', :'c_from_wish'), 'source', '從想做寫出的紀錄跟著想做的來源');
select pg_temp.cook(:'b', '接著亂煮', null, :'c_mine') as c_cont \gset
select is(pg_temp.cmp(:'c_cont', :'c_from_wish'), 'source', '兩個人都接著同一道：彼此也是同一道');

-- 自己打菜名的想做寫成紀錄：不算有來源
select pg_temp.wish(:'a', '日式蒸蛋') as w_plain \gset
select pg_temp.cook(:'a', '日式蒸蛋', null, null, null, :'w_plain') as c_plain \gset
select is((select has_source from private.match_items where cook_id = :'c_plain'), false, '自己的想做不算來源');
select is(pg_temp.cmp(:'c_plain', :'w_b'), 'name', '所以還是看字典的名稱與別名');

-- 同一個版本共用來源
select pg_temp.cook(:'a', '日式蒸蛋', :'uc') as v1 \gset
select version_id as ver from public.cooks where id = :'v1' \gset
select pg_temp.cook(:'a', '日式蒸蛋第二次', null, null, :'ver') as v2 \gset
select is(pg_temp.cmp(:'v2', :'w_same'), 'source', '又做了一次沒附網址：跟著版本的來源');

---------------------------------------------------------------------------
-- 資料變了會重算
---------------------------------------------------------------------------
select pg_temp.cook(:'a', '後來才補連結') as c_late \gset
select pg_temp.wish(:'b', '想做後來', null, :'c_late') as w_late \gset
select is(pg_temp.cmp(:'w_late', :'w_url'), 'no', '還沒有網址');
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_late', 'ancestor', :'ua');
select is(pg_temp.cmp(:'w_late', :'w_url'), 'source', '紀錄補上網址，從它收進來的想做也跟著');
delete from public.cook_sources where cook_id = :'c_late';
select is(pg_temp.cmp(:'w_late', :'w_url'), 'no', '拿掉網址就不算了');
update public.cooks set title = '完全不同的名字' where id = :'c_late';
select is(pg_temp.cmp(:'c_late', :'w_url'), 'name', '改菜名會重算');
-- 草稿不進比對的資料
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status)
  select private.uuid_v7(), :'a', :'ver', '草稿的名字', current_date, 'friends', 'draft';
select is((select count(*)::int from private.match_items where title_key = '草稿的名字'), 0, '草稿沒有列');
-- 互相接來接去：會停，拿掉之後不留舊的來源
select pg_temp.cook(:'a', '繞圈甲') as l1 \gset
select pg_temp.cook(:'b', '繞圈乙', null, :'l1') as l2 \gset
select version_id as lv from public.cooks where id = :'l1' \gset
select pg_temp.cook(:'a', '繞圈甲二', null, null, :'lv') as l3 \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'l3', 'adopt', :'l2');
select is(pg_temp.cmp(:'l1', :'l2'), 'source', '互相接來接去不會停不下來');
delete from public.cook_sources where cook_id in (:'l2', :'l3');
select is(pg_temp.cmp(:'l1', :'l2'), 'no', '都拿掉之後就沒關係了');
-- 字典更新後重算
select pg_temp.wish(:'b', '另一個新別名') as w_new \gset
update public.dishes set aliases = aliases || '另一個新別名'::text, match_terms = match_terms || '另一個新別名'::text where id = private.match_dish('茶碗蒸');
select is(pg_temp.cmp(:'w_new', :'w_c'), 'no', '字典剛改、還沒重算');
select private.rematch_dishes() as _ \gset
select is(pg_temp.cmp(:'w_new', :'w_c'), 'name', '字典更新後跟著重算');

---------------------------------------------------------------------------
-- 畫面用的函式
---------------------------------------------------------------------------
create function pg_temp.between(p_viewer uuid, p_friend uuid, p_title text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.login_as(p_viewer);
  select string_agg(s.kind, ',') into v from public.shared_dishes(p_friend) s where s.dish_name = p_title;
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.soc(p_viewer uuid, p_wish uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select p.wish into v from public.post_card(p_wish) p;
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.mywish(p_viewer uuid, p_cook uuid) returns text language plpgsql as $$
declare v text;
begin
  perform tests.login_as(p_viewer);
  select m.relation into v from public.cook_my_wish(p_cook) m;
  perform tests.logout();
  return v;
end;
$$;
-- 重新來過，免得前面的資料互相影響
update public.wishes set deleted_at = now();
update public.cooks set deleted_at = now() where status = 'published';

-- 朋友想做我做過的菜（字典沒對到、沒有網址）
select pg_temp.cook(:'a', '阿傑獨門料理') as s1 \gset
select pg_temp.wish(:'b', '阿傑的那一道', null, :'s1') as s1w \gset
select is(pg_temp.between(:'a', :'b', '阿傑的那一道'), 'i_cooked_they_want', '我們之間：他想做、我做過');
select is(pg_temp.between(:'b', :'a', '阿傑獨門料理'), 'they_cooked_i_want', '從他那邊看也是');

-- 截圖的動態卡片
select pg_temp.wish(:'a', '七味粉日式蒸蛋', :'ua') as p1 \gset
select pg_temp.wish(:'b', '茶碗蒸', :'ub') as p2 \gset
select is((pg_temp.soc(:'a', :'p1') ->> 'also_count')::int, 0, '想做卡：不再寫朋友也想做這道');
select is(pg_temp.between(:'a', :'b', '茶碗蒸'), null, '我們之間也沒有');

-- 同名、來源不同：也想做算，「已在想做」不算
select pg_temp.wish(:'c', '茶碗蒸', :'uc') as p3 \gset
select is(pg_temp.soc(:'c', :'p2') ->> 'you_also', 'true', '同名、來源不同：你也想做');
select is(pg_temp.soc(:'c', :'p2') ->> 'already_mine', 'false', '但還可以再收這一個做法');
select is((pg_temp.soc(:'a', :'p2') ->> 'also_count')::int, 1, '朋友看到的也想做');
select pg_temp.cook(:'b', '茶碗蒸', :'ub') as p4 \gset
select is(pg_temp.mywish(:'c', :'p4'), 'same_name', '紀錄頁：同名、來源不同是 same_name');
select pg_temp.wish(:'c', '蒸蛋要收這個', :'ub') as p5 \gset
select is(pg_temp.mywish(:'c', :'p4'), 'same_dish', '有同一個來源的想做就優先');
select is(pg_temp.soc(:'c', :'p2') ->> 'already_mine', 'true', '收過同一個網址：已在想做');

-- 我們之間：同一道菜只出現一次；中間那筆不會把兩筆不同道的接成一對
select pg_temp.cook(:'a', '豆花') as t1 \gset
select pg_temp.wish(:'a', '豆花') as t2 \gset
select pg_temp.cook(:'c', '豆花') as t3 \gset
select pg_temp.wish(:'c', '豆花') as t4 \gset
select is(pg_temp.between(:'a', :'c', '豆花'), 'both_cooked', '兩邊都做過也都想做：只進都做過');

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select is(has_table_privilege('authenticated', 'private.match_items', 'select'), false, 'App 讀不到比對的資料');
select is((select relrowsecurity from pg_class where oid = 'private.match_items'::regclass), true, '有開 RLS');
select is(has_function_privilege('authenticated', 'private.match_pairs(private.match_items[],uuid[])', 'execute'), false, 'App 不能直接呼叫');

select * from finish();
rollback;
