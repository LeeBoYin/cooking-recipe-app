-- 朋友卡片（02 I〈朋友卡片〉）：my_friend_cards 的兩行摘要、關係、排序、可見範圍，以及配對和 shared_dishes 一致
-- a 是看的人；每一段用自己的一組朋友，名字就是信箱開頭
begin;
select plan(51);

select tests.create_user('a@zhusha.test') as a \gset

create temp table dd as select row_number() over (order by id) as n, name from (select id, name from public.dishes order by id limit 20) x;
create function pg_temp.name(p_n int) returns text language sql as $$ select name from dd where n = p_n $$;

-- 加一位好友，p_days 越大越早加
create function pg_temp.friend(p_name text, p_days int default 0) returns uuid language plpgsql as $$
declare
  v_a uuid := (select id from auth.users where email = 'a@zhusha.test');
  v uuid := tests.create_user(p_name || '@zhusha.test');
begin
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(v_a, v), greatest(v_a, v), 'accepted', v_a, 'invite', now() - p_days * interval '1 day');
  return v;
end;
$$;

create function pg_temp.cook(
  p_user uuid, p_title text, p_at timestamptz, p_ancestor uuid default null, p_visibility text default 'friends', p_status text default 'published'
) returns uuid language plpgsql as $$
declare
  v_version uuid := private.uuid_v7();
  v uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_version, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status) values (v, p_user, v_version, p_title, '2026-01-01', p_visibility, 'draft');
  if p_ancestor is not null then insert into public.cook_sources (cook_id, kind, ancestor_id) values (v, 'ancestor', p_ancestor); end if;
  if p_status = 'published' then update public.cooks set status = 'published', published_at = p_at where id = v; end if;
  return v;
end;
$$;

-- 收進來的時間由資料庫設定；測試要指定時間，這個交易裡先關掉
alter table public.wishes disable trigger set_timestamps;
-- p_at 是分享到動態的時間（沒分享就是收進來的時間）；收進來一律早一年，才分得出用的是哪一個
create function pg_temp.wish(
  p_user uuid, p_title text, p_at timestamptz, p_shared boolean default true, p_ancestor uuid default null,
  p_done timestamptz default null, p_cooked uuid default null
) returns uuid language plpgsql as $$
declare
  v uuid := private.uuid_v7();
begin
  insert into public.wishes (id, user_id, title, note, shared_to_feed, ancestor_id, done_at, cooked_cook_id, created_at)
  values (v, p_user, p_title, '秘密備註', p_shared, p_ancestor, p_done, p_cooked, case when p_shared then p_at - interval '1 year' else p_at end);
  update public.posts set published_at = p_at where id = v;
  return v;
end;
$$;

-- 一張卡片：每行的種類與菜名，例「both_cooked 水餃 / wants 滷肉飯」；沒有摘要是空字串、沒有這張卡是 null
create function pg_temp.card(p_friend uuid) returns text language plpgsql as $$
declare
  v_a uuid := (select id from auth.users where email = 'a@zhusha.test');
  v text;
begin
  perform tests.login_as(v_a);
  select coalesce((
    select string_agg((l ->> 'kind') || ' ' || (l ->> 'dish_name'), ' / ' order by o)
    from jsonb_array_elements(c.lines) with ordinality x(l, o)
  ), '') into v
  from public.my_friend_cards() c where c.friend_id = p_friend;
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.line(p_friend uuid, p_n int) returns jsonb language plpgsql as $$
declare
  v_a uuid := (select id from auth.users where email = 'a@zhusha.test');
  v jsonb;
begin
  perform tests.login_as(v_a);
  select c.lines -> (p_n - 1) into v from public.my_friend_cards() c where c.friend_id = p_friend;
  perform tests.logout();
  return v;
end;
$$;

-- 兩行的日期，例「06-30 / 06-27」
create function pg_temp.dates(p_friend uuid) returns text language sql as $$
  select concat_ws(' / ', to_char((pg_temp.line(p_friend, 1) ->> 'at')::timestamptz, 'MM-DD'), to_char((pg_temp.line(p_friend, 2) ->> 'at')::timestamptz, 'MM-DD'))
$$;

select private.uuid_v7() as ux \gset
select private.uuid_v7() as uy \gset
select private.uuid_v7() as uz \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ux', 'web:t.example/x', 'https://t.example/x', 'article', 't.example', 'ok', 'https://t.example/x.jpg'),
  (:'uy', 'web:t.example/y', 'https://t.example/y', 'article', 't.example', 'ok', null),
  (:'uz', 'web:t.example/z', 'https://t.example/z', 'article', 't.example', 'ok', 'https://t.example/z.jpg');

---------------------------------------------------------------------------
-- 例子：兩行是他自己最近的兩件事
---------------------------------------------------------------------------
select pg_temp.friend('jay') as j \gset
select pg_temp.cook(:'a', '紅燒肉', now()) as ja \gset
select pg_temp.cook(:'a', '薑母鴨', now() - interval '60 days') as jb \gset
select pg_temp.cook(:'j', '蛤蜊湯', now() - interval '1 day') as j1 \gset
select pg_temp.wish(:'j', '薑母鴨', now() - interval '3 days') as j2 \gset
select pg_temp.cook(:'j', '紅燒肉', now() - interval '21 days') as j3 \gset
select is(pg_temp.card(:'j'), 'cooked 蛤蜊湯 / i_cooked_they_want 薑母鴨', '他最近的兩件事；我今天做的不會把他 3 週前的排上來');
select results_eq(
  format($$select (pg_temp.line(%1$L, 1) ->> 'at')::timestamptz, (pg_temp.line(%1$L, 2) ->> 'at')::timestamptz$$, :'j'),
  $$values (now() - interval '1 day', now() - interval '3 days')$$,
  '日期只看他那一邊'
);
select results_eq(
  format($$select l ->> 'their_wish_id', l ->> 'their_cook_id', l ->> 'my_cook_id', l ->> 'my_wish_id' from pg_temp.line(%L, 2) l$$, :'j'),
  format($$values (%L, null::text, %L, null::text)$$, :'j2', :'jb'),
  '有關係的那一行回兩邊的那一筆'
);
-- 我的動作只改小字，不改兩行的內容順序與日期
select pg_temp.cook(:'a', '蛤蜊湯', now()) as jc \gset
select pg_temp.cook(:'a', '紅燒肉', now()) as jd \gset
select is(pg_temp.card(:'j'), 'both_cooked 蛤蜊湯 / i_cooked_they_want 薑母鴨', '我做了：只有關係變了');
select is((pg_temp.line(:'j', 1) ->> 'at')::timestamptz, now() - interval '1 day', '日期不變');

---------------------------------------------------------------------------
-- 六種小字與各自的時間
---------------------------------------------------------------------------
select pg_temp.friend('rel') as f \gset
select is(pg_temp.card(:'f'), '', '什麼都沒有：有卡片、沒有摘要');

select pg_temp.wish(:'a', '都想做的菜', '2026-03-09', false) as m1 \gset
select pg_temp.wish(:'f', '都想做的菜', '2026-02-01') as t1 \gset
select is(pg_temp.card(:'f'), 'both_want 都想做的菜', '都想做；只有一件事就只有一行');
select results_eq(
  format($$select l ->> 'their_wish_id', l ->> 'my_wish_id', l ->> 'their_cook_id', l ->> 'my_cook_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'f'),
  format($$values (%L, %L, null::text, null::text, '2026-02-01'::timestamptz)$$, :'t1', :'m1'),
  '時間是他分享到動態的時間，不是收進來的時間，也不是我那一邊的'
);

select pg_temp.wish(:'f', '他想我做過', '2026-04-02') as t2 \gset
select pg_temp.cook(:'a', '他想我做過', '2026-07-01') as m2 \gset
select is(pg_temp.card(:'f'), 'i_cooked_they_want 他想我做過 / both_want 都想做的菜', '他想做、我做過');
select is(pg_temp.dates(:'f'), '04-02 / 02-01', '我比較晚做也不改日期');

select pg_temp.cook(:'f', '他做過我想', '2026-05-01') as t3 \gset
select pg_temp.wish(:'a', '他做過我想', '2026-05-02', false) as m3 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 他做過我想 / i_cooked_they_want 他想我做過', '他做過、我想做');

select pg_temp.cook(:'f', '都做過的菜', '2026-06-01') as t4 \gset
select pg_temp.cook(:'a', '都做過的菜', '2026-06-02', null, 'private') as m4 \gset
select is(pg_temp.card(:'f'), 'both_cooked 都做過的菜 / they_cooked_i_want 他做過我想', '都做過：我只有自己看的紀錄也算');
select results_eq(
  format($$select l ->> 'their_cook_id', l ->> 'my_cook_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'f'),
  format($$values (%L, %L, '2026-06-01'::timestamptz)$$, :'t4', :'m4'),
  '紀錄用他發佈的時間'
);

-- 標成做過了：算做過，用標記的時間
select pg_temp.wish(:'f', '標成做過的菜', '2026-06-03', true, null, '2026-07-01') as t5 \gset
select pg_temp.wish(:'a', '標成做過的菜', '2026-06-04', false) as m5 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 標成做過的菜 / both_cooked 都做過的菜', '他標成做過了算做過');
select is(pg_temp.dates(:'f'), '07-01 / 06-01', '標成做過了用標記的時間');

select pg_temp.cook(:'f', '只有他做', '2026-07-02') as t6 \gset
select pg_temp.wish(:'f', '只有他想', '2026-07-03') as t7 \gset
select is(pg_temp.card(:'f'), 'wants 只有他想 / cooked 只有他做', '和我無關：wants、cooked');
select is(
  (select bool_and(l::text not like '%秘密%') from pg_temp.line(:'f', 1) l), true, '不回備註'
);

---------------------------------------------------------------------------
-- 我同時做過和想做：算做過
---------------------------------------------------------------------------
select pg_temp.friend('mix') as x \gset
select pg_temp.cook(:'a', '又做又想', '2026-01-01') as xa \gset
select pg_temp.wish(:'a', '又做又想', '2026-01-05', false) as xb \gset
select pg_temp.wish(:'x', '又做又想', '2026-02-01') as x1 \gset
select is(pg_temp.card(:'x'), 'i_cooked_they_want 又做又想', '他想做、我做過也想做');
select results_eq(
  format($$select l ->> 'my_cook_id', l ->> 'my_wish_id' from pg_temp.line(%L, 1) l$$, :'x'),
  format($$values (%L, null::text)$$, :'xa'),
  '我這邊回做過的那一筆，即使想做比較新'
);
select pg_temp.cook(:'a', '又做又想', '2026-01-03') as xc \gset
select is(pg_temp.line(:'x', 1) ->> 'my_cook_id', :'xc', '做過好幾次回最近的');
select pg_temp.cook(:'x', '又做又想', '2026-03-01') as x2 \gset
select is(pg_temp.card(:'x'), 'both_cooked 又做又想', '他後來做了同一道：只留新的');

---------------------------------------------------------------------------
-- 兩行不是同一道菜
---------------------------------------------------------------------------
select pg_temp.friend('many') as h \gset
select pg_temp.cook(:'h', '更早的另一道', '2026-01-01') as h0 \gset
select pg_temp.cook(:'h', '一直做的菜', '2026-05-01') as h1 \gset
select pg_temp.cook(:'h', '一直做的菜', '2026-05-02') as h2 \gset
select pg_temp.cook(:'h', '一直做的菜', '2026-05-03') as h3 \gset
select pg_temp.wish(:'h', '一直做的菜', '2026-05-04') as h4 \gset
select is(pg_temp.card(:'h'), 'wants 一直做的菜 / cooked 更早的另一道', '同一道連續好幾筆：第 2 行找得到更早的另一道');
select results_eq(
  format($$select l ->> 'their_wish_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'h'),
  format($$values (%L, '2026-05-04'::timestamptz)$$, :'h4'),
  '同一道只留最新的那一筆'
);

-- 用比對規則，不是只比菜名
select pg_temp.friend('same') as s \gset
select pg_temp.cook(:'s', '蒸蛋甲', '2026-05-02', :'ux'), pg_temp.cook(:'a', '蒸蛋甲', '2026-05-03') as y1 \gset
select pg_temp.wish(:'s', '換個名字的蛋', '2026-05-01', true, :'ux') as y2 \gset
select is(pg_temp.card(:'s'), 'both_cooked 蒸蛋甲', '來源相同就是同一道，沒有別的就只放一行');
select pg_temp.wish(:'s', '舊的另一道', '2026-01-01') as y3 \gset
select is(pg_temp.card(:'s'), 'both_cooked 蒸蛋甲 / wants 舊的另一道', '往後找下一件');

-- 關係看這一筆，不拿他同一道菜的另一筆來寫：他的兩筆同名，一筆有來源、一筆沒有
select pg_temp.friend('per') as p1 \gset
select pg_temp.cook(:'a', '網路上的蛋', '2026-01-01', :'uy') as z0 \gset
select pg_temp.cook(:'p1', '他的布丁', '2026-04-01', :'uy') as z1 \gset
select pg_temp.cook(:'p1', '他的布丁', '2026-04-02', :'uz') as z2 \gset
select is(pg_temp.card(:'p1'), 'cooked 他的布丁', '最新那一筆和我的來源不同：不拿舊的那筆寫「都做過」');

select pg_temp.friend('once') as o \gset
select pg_temp.wish(:'o', '先想後做', '2026-04-01') as o1 \gset
select pg_temp.cook(:'o', '先想後做', '2026-04-09') as o2 \gset
select is(pg_temp.card(:'o'), 'cooked 先想後做', '他想做、後來做了：只留新的');

---------------------------------------------------------------------------
-- 看得到的才算
---------------------------------------------------------------------------
select pg_temp.friend('news') as n \gset
select pg_temp.cook(:'n', '他的菜', '2026-05-01') as n1 \gset
select is(pg_temp.card(:'n'), 'cooked 他的菜', '只有一件事');
select pg_temp.wish(:'n', '他的想做', '2026-05-02', true, :'uz') as n2 \gset
select is(pg_temp.card(:'n'), 'wants 他的想做 / cooked 他的菜', '紀錄和想做照時間排');
select results_eq(
  format($$select l ->> 'their_wish_id', l ->> 'their_thumb_path', l ->> 'their_thumb_url', l ->> 'my_cook_id', l ->> 'my_wish_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'n'),
  format($$values (%L, null::text, 'https://t.example/z.jpg', null::text, null::text, '2026-05-02'::timestamptz)$$, :'n2'),
  '和我無關就沒有我這一邊；沒有照片用祖先的縮圖'
);
-- 看不到的都不算：沒分享的想做、只有自己的紀錄、草稿、刪掉的
select pg_temp.wish(:'n', '沒分享的', '2026-05-10', false) as n3 \gset
select pg_temp.cook(:'n', '只有自己的', '2026-05-10', null, 'private') as n4 \gset
select pg_temp.cook(:'n', '草稿', '2026-05-10', null, 'friends', 'draft') as n5 \gset
select pg_temp.cook(:'n', '刪掉的', '2026-05-10') as n6 \gset
update public.cooks set deleted_at = now() where id = :'n6';
select pg_temp.wish(:'n', '刪掉的想做', '2026-05-10') as n7 \gset
update public.wishes set deleted_at = now() where id = :'n7';
select pg_temp.cook(:'a', t, '2026-05-11') from unnest(array['沒分享的', '只有自己的', '草稿', '刪掉的', '刪掉的想做']) t;
select is(pg_temp.card(:'n'), 'wants 他的想做 / cooked 他的菜', '他看不到的紀錄與沒分享的想做不出現，也不影響結果');
-- 想做寫出的紀錄：看得到就是那筆紀錄；只有自己看得到時只說做過，不給紀錄
select pg_temp.wish(:'n', '寫出私人紀錄', '2026-05-20', true, null, null, :'n4') as n8 \gset
select results_eq(
  format($$select l ->> 'kind', l ->> 'dish_name', l ->> 'their_cook_id', l ->> 'their_wish_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'n'),
  format($$values ('cooked', '寫出私人紀錄', null::text, %L, '2026-05-20'::timestamptz)$$, :'n8'),
  '寫出的紀錄看不到：不給紀錄，也不透露它的時間'
);
insert into storage.objects (bucket_id, name) select 'photos', format('users/%s/%s%s', :'n', :'n1', s) from unnest(array['.webp', '_feed.webp', '_thumb.webp']) s;
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
values (:'n1', :'n', 'cook', :'n1', 0, format('users/%s/%s.webp', :'n', :'n1'), format('users/%s/%s_feed.webp', :'n', :'n1'), format('users/%s/%s_thumb.webp', :'n', :'n1'), 100, 100);
select pg_temp.wish(:'a', '他的菜', '2026-06-01', false) as n9 \gset
update public.wishes set deleted_at = now() where id in (:'n8', :'n2');
select is(pg_temp.line(:'n', 1) ->> 'their_thumb_path', format('users/%s/%s_thumb.webp', :'n', :'n1'), '紀錄的縮圖是照片路徑');
select is(pg_temp.line(:'n', 2), null::jsonb, '只剩一件事');

---------------------------------------------------------------------------
-- 兩位朋友互不影響：我的同一筆同時對到兩位；配對和 shared_dishes 一致
---------------------------------------------------------------------------
select pg_temp.friend('p') as p \gset
select pg_temp.friend('q') as q \gset
select pg_temp.cook(:'a', '共同的菜', '2026-05-01') as z1 \gset
select pg_temp.cook(:'p', '共同的菜', '2026-05-02') as z2 \gset
select pg_temp.wish(:'q', '共同的菜', '2026-05-03') as z3 \gset
select is(pg_temp.card(:'p'), 'both_cooked 共同的菜', 'p 和我都做過');
select is(pg_temp.card(:'q'), 'i_cooked_they_want 共同的菜', 'p 排在前面的配對，不會把 q 的去掉');
select bag_eq(
  format('select friend_id, rank, gkey, latest from private.friend_dish_pairs(%L, array[%L, %L, %L, %L]::uuid[])', :'a', :'p', :'q', :'f', :'h'),
  format('select x.* from unnest(array[%L, %L, %L, %L]::uuid[]) u(id) cross join lateral (select friend_id, rank, gkey, latest from private.friend_dish_pairs(%L, array[u.id])) x', :'p', :'q', :'f', :'h', :'a'),
  '一次算好幾位和一位一位算的結果一樣'
);
select tests.login_as(:'a');
create temp table sr as select * from public.shared_dishes(:'j');
create temp table fc as select l ->> 'kind' as kind, l ->> 'dish_name' as name
  from public.my_friend_cards() c cross join lateral jsonb_array_elements(c.lines) l where c.friend_id = :'j';
select tests.logout();
select is((select count(*)::int from fc where kind not in ('cooked', 'wants')), 2, '前提');
select is_empty(
  $$select kind, name from fc where kind not in ('cooked', 'wants') except select kind, dish_name from sr$$,
  '有關係的那幾行，分組和 shared_dishes 相同'
);

---------------------------------------------------------------------------
-- 排序
---------------------------------------------------------------------------
-- 先把前面的朋友都移除，只留這一段的
delete from public.friendships where :'a'::uuid in (user_low_id, user_high_id);
select pg_temp.friend('s1', 9) as s1 \gset
select pg_temp.friend('s2', 8) as s2 \gset
select pg_temp.friend('s3', 7) as s3 \gset
select pg_temp.friend('s4', 6) as s4 \gset
select pg_temp.friend('s5', 1) as s5 \gset
select pg_temp.cook(:'s1', '排序一', '2026-05-10') as s1c \gset
select pg_temp.cook(:'s2', '排序二', '2026-05-09') as s2c \gset
select pg_temp.cook(:'s5', '排序五', '2026-05-20') as s5c \gset
insert into public.friend_preferences (user_id, friend_id, mute_feed, mute_look_invites) values (:'a', :'s5', true, false), (:'a', :'s2', false, true);
create function pg_temp.names() returns text language plpgsql as $$
declare
  v text;
begin
  perform tests.login_as((select id from auth.users where email = 'a@zhusha.test'));
  select string_agg(c.display_name, ' ' order by c.o) into v from (select * from public.my_friend_cards() with ordinality t(friend_id, display_name, bio, avatar_path, muted, look_muted, lines, joined_at, o)) c;
  perform tests.logout();
  return v;
end;
$$;
select is(pg_temp.names(), 's1 s2 s4 s3 s5', '他的動作新到舊 → 沒有摘要的（新加的在前）→ 不看動態的');
select is(pg_temp.card(:'s5'), '', '不看動態：有卡片、沒有摘要');
select tests.login_as(:'a');
select results_eq(
  format('select muted, look_muted from public.my_friend_cards() where friend_id in (%L, %L) order by muted', :'s2', :'s5'),
  $$values (false, true), (true, false)$$, 'muted 與 look_muted'
);
select tests.logout();
update public.user_identities set bio = '愛做菜' where user_id = :'s1';
select tests.login_as(:'a');
select results_eq(
  format('select display_name, bio, avatar_path from public.my_friend_cards() where friend_id = %L', :'s1'),
  $$values ('s1', '愛做菜', null::text)$$, '暱稱、自我介紹、頭像'
);
select tests.logout();
-- 建立時間由資料庫設定，這個交易裡先關掉
alter table public.user_identities disable trigger set_timestamps;
update public.user_identities set created_at = '2025-11-20' where user_id = :'s1';
alter table public.user_identities enable trigger set_timestamps;
select tests.login_as(:'a');
select is((select joined_at from public.my_friend_cards() where friend_id = :'s1'), '2025-11-20'::timestamptz, '加入煮啥的時間');
select tests.logout();
-- 我的動作改變小字，不改變排序
select pg_temp.cook(:'a', '排序二', '2026-06-01') as s2m \gset
select is(pg_temp.card(:'s2'), 'both_cooked 排序二', '我做了：變成都做過');
select is(pg_temp.names(), 's1 s2 s4 s3 s5', '但卡片不會往上排');
select pg_temp.wish(:'s2', '排序二', '2026-05-09 12:00') as s2w \gset
select pg_temp.cook(:'s2', '排序二之二', '2026-05-01') as s2d \gset
select pg_temp.wish(:'a', '排序二之二', '2026-06-02', false) as s2n \gset
select is(pg_temp.card(:'s2'), 'i_cooked_they_want 排序二 / they_cooked_i_want 排序二之二', '兩行各自寫關係');
select is(pg_temp.names(), 's1 s2 s4 s3 s5', '排序還是一樣');
select pg_temp.cook(:'s2', '新的菜', '2026-05-11') as s2e \gset
select is(pg_temp.names(), 's2 s1 s4 s3 s5', '他有新動作才往上排');

---------------------------------------------------------------------------
-- 看不到的人與權限
---------------------------------------------------------------------------
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'s1'), (:'s4', :'a');
update public.user_profiles set status = 'suspended' where user_id = :'s3';
select is(pg_temp.names(), 's2 s5', '我封鎖的、封鎖我的、停用的都不出現；移除的好友也不在');
select tests.login_as(:'s3');
select throws_ok('select * from public.my_friend_cards()', '42501', null, '停用的帳號不能呼叫');
select tests.logout();

select * from finish();
rollback;
