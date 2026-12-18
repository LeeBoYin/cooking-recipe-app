-- 2-99「我」頁的朋友卡片（02 I〈朋友卡片〉）：my_friend_cards 的摘要、排序、可見範圍，以及和 shared_dishes 一致
-- a 是看的人；每一段用自己的一組朋友，名字就是信箱開頭
begin;
select plan(45);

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

select private.uuid_v7() as ux \gset
select private.uuid_v7() as uy \gset
select private.uuid_v7() as uz \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ux', 'web:t.example/x', 'https://t.example/x', 'article', 't.example', 'ok', 'https://t.example/x.jpg'),
  (:'uy', 'web:t.example/y', 'https://t.example/y', 'article', 't.example', 'ok', null),
  (:'uz', 'web:t.example/z', 'https://t.example/z', 'article', 't.example', 'ok', 'https://t.example/z.jpg');

---------------------------------------------------------------------------
-- 四種關係與各自的時間
---------------------------------------------------------------------------
select pg_temp.friend('rel') as f \gset
select is(pg_temp.card(:'f'), '', '什麼都沒有：有卡片、沒有摘要');

select pg_temp.wish(:'a', '都想做的菜', '2026-03-01', false) as m1 \gset
select pg_temp.wish(:'f', '都想做的菜', '2026-02-01') as t1 \gset
select is(pg_temp.card(:'f'), 'both_want 都想做的菜', '都想做；近況是同一道，只放一行');
select results_eq(
  format($$select l ->> 'their_wish_id', l ->> 'my_wish_id', l ->> 'their_cook_id', l ->> 'my_cook_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'f'),
  format($$values (%L, %L, null::text, null::text, '2026-03-01'::timestamptz)$$, :'t1', :'m1'),
  '兩邊較新的時間：我沒分享的想做用收進來的時間'
);
update public.wishes set shared_to_feed = true where id = :'m1';
update public.posts set published_at = '2026-03-05' where id = :'m1';
select is((pg_temp.line(:'f', 1) ->> 'at')::timestamptz, '2026-03-05'::timestamptz, '我分享的想做用分享到動態的時間');

select pg_temp.wish(:'f', '他想我做過', '2026-04-02') as t2 \gset
select pg_temp.cook(:'a', '他想我做過', '2026-04-01') as m2 \gset
select is(pg_temp.card(:'f'), 'i_cooked_they_want 他想我做過 / both_want 都想做的菜', '他想做、我做過；第 2 行遞補下一件關係');
select is((pg_temp.line(:'f', 1) ->> 'at')::timestamptz, '2026-04-02'::timestamptz, '他的想做用分享到動態的時間，不是收進來的時間');

select pg_temp.cook(:'f', '他做過我想', '2026-05-01') as t3 \gset
select pg_temp.wish(:'a', '他做過我想', '2026-05-02', false) as m3 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 他做過我想 / i_cooked_they_want 他想我做過', '他做過、我想做');

select pg_temp.cook(:'f', '都做過的菜', '2026-06-01') as t4 \gset
select pg_temp.cook(:'a', '都做過的菜', '2026-06-02', null, 'private') as m4 \gset
select is(pg_temp.card(:'f'), 'both_cooked 都做過的菜 / they_cooked_i_want 他做過我想', '都做過：我只有自己的紀錄也算');
select results_eq(
  format($$select l ->> 'their_cook_id', l ->> 'my_cook_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'f'),
  format($$values (%L, %L, '2026-06-02'::timestamptz)$$, :'t4', :'m4'),
  '紀錄用發佈時間'
);
-- 標成做過了：用標記的時間
select pg_temp.wish(:'f', '標成做過的菜', '2026-06-03', true, null, '2026-07-01') as t5 \gset
select pg_temp.wish(:'a', '標成做過的菜', '2026-06-04', false) as m5 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 標成做過的菜 / both_cooked 都做過的菜', '標成做過了算做過');
select is((pg_temp.line(:'f', 1) ->> 'at')::timestamptz, '2026-07-01'::timestamptz, '標成做過了用標記的時間');
-- 近況是另一道菜
select pg_temp.wish(:'f', '只有他想做', '2026-06-20') as t6 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 標成做過的菜 / both_cooked 都做過的菜', '近況取最新的：標記的時間比新的想做晚');
select pg_temp.wish(:'f', '只有他想做二', '2026-07-02') as t7 \gset
select is(pg_temp.card(:'f'), 'they_cooked_i_want 標成做過的菜 / wants 只有他想做二', '近況是別道菜：第 2 行放近況');
select is(
  (select bool_and(l::text not like '%秘密%') from pg_temp.line(:'f', 1) l), true, '不回備註'
);

-- 和 shared_dishes 一致：每位朋友的每一道菜、分組、兩邊的那一筆都一樣（換成 private 的配對來比）
create temp table sd as select * from private.friend_dish_pairs(:'a', array[:'f'::uuid]);
select tests.login_as(:'a');
create temp table sr as select * from public.shared_dishes(:'f');
select tests.logout();
select bag_eq(
  $$select (array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'])[rank], t_title, gkey, latest from sd$$,
  'select kind, dish_name, dish_key, latest_at from sr',
  '配對、分組和 shared_dishes 一致'
);
select is(
  (select count(*)::int from sr where kind || ' ' || dish_name in ('they_cooked_i_want 標成做過的菜')), 1, '卡片第 1 行的分組和 shared_dishes 相同'
);

---------------------------------------------------------------------------
-- 時間相同：他做過我想做 → 他想做我做過 → 都做過 → 都想做
---------------------------------------------------------------------------
select pg_temp.friend('tie') as g \gset
select pg_temp.wish(:'g', '同分都想', '2026-05-05'), pg_temp.wish(:'a', '同分都想', '2026-05-05', false) as tie4 \gset
select pg_temp.cook(:'g', '同分都做', '2026-05-05'), pg_temp.cook(:'a', '同分都做', '2026-05-05') as tie3 \gset
select is(pg_temp.card(:'g'), 'both_cooked 同分都做 / both_want 同分都想', '同分：都做過在都想做前面');
select pg_temp.wish(:'g', '同分他想', '2026-05-05'), pg_temp.cook(:'a', '同分他想', '2026-05-05') as tie2 \gset
select is(split_part(pg_temp.card(:'g'), ' / ', 1), 'i_cooked_they_want 同分他想', '同分：他想做我做過在都做過前面');
select pg_temp.cook(:'g', '同分我想', '2026-05-05'), pg_temp.wish(:'a', '同分我想', '2026-05-05', false) as tie1 \gset
select is(split_part(pg_temp.card(:'g'), ' / ', 1), 'they_cooked_i_want 同分我想', '同分：他做過我想做最前面');

---------------------------------------------------------------------------
-- 同一道菜用比對規則，不是只比 id
---------------------------------------------------------------------------
select pg_temp.friend('same') as h \gset
-- 第 1 行是他做的那筆；近況是另一則同一個網址、菜名不同的想做
select pg_temp.cook(:'h', '蒸蛋甲', '2026-05-01', :'ux'), pg_temp.cook(:'a', '蒸蛋甲', '2026-05-03') as x1 \gset
select is(pg_temp.card(:'h'), 'both_cooked 蒸蛋甲', '前提');
select pg_temp.wish(:'h', '換個名字的蛋', '2026-05-02', true, :'ux') as x2 \gset
select is(pg_temp.card(:'h'), 'both_cooked 蒸蛋甲', '近況和第 1 行的來源相同：同一道，沒有別的關係就只放一行');
select pg_temp.wish(:'h', '舊的關係', '2026-01-01'), pg_temp.wish(:'a', '舊的關係', '2026-01-02', false) as x3 \gset
select is(pg_temp.card(:'h'), 'both_cooked 蒸蛋甲 / both_want 舊的關係', '遞補下一件關係');

-- 他有兩筆同名、來源不同的，各自對到我的一筆：shared_dishes 是兩列，卡片不放兩行同一道菜
select pg_temp.friend('twin') as w \gset
select pg_temp.cook(:'w', '他的蛋', '2026-05-02', :'ux'), pg_temp.cook(:'a', '我的蛋甲', '2026-05-02', :'ux') as w1 \gset
select pg_temp.wish(:'w', '他的蛋', '2026-05-01', true, :'uy'), pg_temp.cook(:'a', '我的蛋乙', '2026-05-01', :'uy') as w2 \gset
select is(pg_temp.card(:'w'), 'both_cooked 他的蛋', '遞補的那一件也不能和第 1 行同一道');

---------------------------------------------------------------------------
-- 近況
---------------------------------------------------------------------------
select pg_temp.friend('news') as n \gset
select pg_temp.cook(:'n', '他的菜', '2026-05-01') as n1 \gset
select is(pg_temp.card(:'n'), 'cooked 他的菜', '沒有關係：只有近況');
select pg_temp.wish(:'n', '他的想做', '2026-05-02', true, :'uz') as n2 \gset
select is(pg_temp.card(:'n'), 'wants 他的想做', '紀錄和想做取較新的');
select results_eq(
  format($$select l ->> 'their_wish_id', l ->> 'their_thumb_path', l ->> 'their_thumb_url', l ->> 'my_cook_id', l ->> 'my_wish_id', (l ->> 'at')::timestamptz from pg_temp.line(%L, 1) l$$, :'n'),
  format($$values (%L, null::text, 'https://t.example/z.jpg', null::text, null::text, '2026-05-02'::timestamptz)$$, :'n2'),
  '近況只有他那一邊；沒有照片用祖先的縮圖'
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
select is(pg_temp.card(:'n'), 'wants 他的想做', '看不到的紀錄與沒分享的想做，不出現在近況，也不算你們之間');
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
select is(pg_temp.line(:'n', 1) ->> 'their_thumb_path', format('users/%s/%s_thumb.webp', :'n', :'n1'), '紀錄的縮圖是照片路徑');

---------------------------------------------------------------------------
-- 兩位朋友互不影響：我的同一筆同時對到兩位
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
-- 我的動作改變摘要內容，不改變排序
select pg_temp.cook(:'a', '排序二', '2026-06-01') as s2m \gset
select is(pg_temp.card(:'s2'), 'both_cooked 排序二', '我做了：摘要變成都做過');
select is(pg_temp.names(), 's1 s2 s4 s3 s5', '但卡片不會往上排');
-- 近況因為和第 1 行同一道而沒有顯示，之後我又有別的動作，也不往上排
select pg_temp.wish(:'s2', '排序二', '2026-05-09 12:00') as s2w \gset
select pg_temp.cook(:'s2', '排序二之二', '2026-05-01') as s2d \gset
select is(pg_temp.names(), 's1 s2 s4 s3 s5', '前提');
select pg_temp.wish(:'a', '排序二之二', '2026-06-02', false) as s2n \gset
select is(pg_temp.card(:'s2'), 'they_cooked_i_want 排序二之二 / wants 排序二', '我想做別道：近況又出現');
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
