-- 2-05 接著做與分享想做：想做只有本人讀得到（朋友經 feed_page 拿動態的話、不含備註）、set_wish_shared、
-- 想做接上做出來的紀錄、用了挑朋友的紀錄、接著做（continue、adopt、版本的場地）
-- A 起頭；好友 A–B、A–C（B、C 互相不認識）；D 誰都不認識。
begin;
select plan(67);

create function tests.error_of(p_sql text)
returns text
language plpgsql
as $$
declare
  v_state text;
  v_msg text;
  v_detail text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
  return v_state || ': ' || v_msg || coalesce(' / ' || v_detail, '');
end;
$$;
grant execute on function tests.error_of(text) to authenticated;

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as va2 \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as ca_priv \gset
select private.uuid_v7() as ca2 \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as vb_new \gset
select private.uuid_v7() as cb1 \gset
select private.uuid_v7() as cb2 \gset
select private.uuid_v7() as cb3 \gset
select private.uuid_v7() as cb4 \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as cc1 \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as cd1 \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w4 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'b', :'p1'), (:'b', :'p2'), (:'b', :'p3'), (:'b', :'p4')) t (u, p), (values (''), ('_feed'), ('_thumb')) x (s);

-- A 的紀錄：一筆朋友看得到、一筆只有自己看、一筆同版本的第二筆
insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id) values
  (:'va', :'a', null, null, :'a'),
  (:'va2', :'a', null, null, :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'ca_priv', :'a', :'va2', 'A的私房菜', '2026-11-20', 'published', 'private', now() - interval '3 days'),
  (:'ca2', :'a', :'va', 'A的紅燒肉二', '2026-11-21', 'published', 'friends', now() - interval '2 days');
insert into public.versions (id, user_id, venue_user_id) values (:'vc', :'c', :'c'), (:'vd', :'d', :'d');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cc1', :'c', :'vc', 'C的湯', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'cd1', :'d', :'vd', 'D的湯', '2026-11-20', 'published', 'friends', now() - interval '3 days');

---------------------------------------------------------------------------
-- 想做：分享、動態的話、備註
---------------------------------------------------------------------------
select tests.login_as(:'a');
select is((select shared_to_feed from public.add_wish(:'w1', '薑母鴨', '家裡沒有砂鍋，要借', null, null, null, true, '  冬天來了  ')), true, '收進想做時同時分享');
select is((select share_text from public.wishes where id = :'w1'), '冬天來了', '動態的話去空白');
select is((select note from public.wishes where id = :'w1'), '家裡沒有砂鍋，要借', '備註分開存');
select is((select count(*)::int from public.posts where id = :'w1' and kind = 'wish' and visibility = 'friends'), 1, '分享的想做有一則動態');
select is((select shared_to_feed from public.add_wish(:'w2', '滷肉飯', '私人備註')), false, '沒勾分享：不分享');
select is((select count(*)::int from public.posts where id = :'w2'), 0, '沒分享沒有動態');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, null, null, true, repeat('字', 501))$$, private.uuid_v7()), '22001', null, '動態的話超過 500 字');
select tests.logout();

select tests.login_as(:'b');
select is((select count(*)::int from public.wishes), 0, '朋友讀不到想做這張表（備註不外流）');
select is((select count(*)::int from public.feed_page() where kind = 'wish'), 1, '朋友從動態拿得到分享出去的想做');
select is((select wish ->> 'share_text' from public.feed_page() where kind = 'wish'), '冬天來了', '帶動態的話');
select is((select wish ? 'note' from public.feed_page() where kind = 'wish'), false, '動態裡沒有備註');
select is((select wish ->> 'title' from public.feed_page() where kind = 'wish'), '薑母鴨', '帶菜名');
select tests.logout();
select tests.login_as(:'d');
select is((select count(*)::int from public.feed_page() where kind = 'wish' and author_id = :'a'), 0, '陌生人拿不到');
select tests.logout();

-- set_wish_shared
select tests.login_as(:'a');
select is((select shared_to_feed from public.set_wish_shared(:'w2', true, '  想做這個  ')), true, '之後才分享');
select is((select share_text from public.wishes where id = :'w2'), '想做這個', '分享時寫動態的話');
select is((select count(*)::int from public.posts where id = :'w2' and visibility = 'friends'), 1, '之後分享：建立動態');
select is((select share_text from public.set_wish_shared(:'w2', true, null)), '想做這個', '沒給動態的話就沿用');
select is((select share_text from public.set_wish_shared(:'w2', true, '改一下')), '改一下', '可以改動態的話');
select is((select shared_to_feed from public.set_wish_shared(:'w2', false)), false, '取消分享');
select is((select share_text from public.wishes where id = :'w2'), '改一下', '取消分享後動態的話保留');
select is((select count(*)::int from public.posts where id = :'w2' and visibility = 'friends'), 0, '取消分享：動態對朋友隱藏');
select is((select share_text from public.set_wish_shared(:'w2', true)), '改一下', '再分享沿用上次的話');
select is((select share_text from public.set_wish_shared(:'w2', true, '')), null, '給空字串是清掉');
select throws_ok(format($$select public.set_wish_shared('%s', true, repeat('字', 501))$$, :'w2'), '22001', null, '動態的話太長');
select tests.logout();
select tests.login_as(:'b');
select throws_ok(format($$select public.set_wish_shared('%s', false)$$, :'w1'), 'P0002', 'wish_not_found', '不能改別人的想做');
select tests.logout();

-- 做出來了：想做的動態接上紀錄（看得到才給）
update public.wishes set cooked_cook_id = :'ca' where id = :'w1';
select tests.login_as(:'b');
select is((select wish ->> 'cooked_cook_id' from public.feed_page() where kind = 'wish' and post_id = :'w1'), :'ca', '做出來了：帶紀錄 ID');
select is((select wish ->> 'cooked_title' from public.feed_page() where kind = 'wish' and post_id = :'w1'), 'A的紅燒肉', '帶紀錄的菜名');
select tests.logout();
update public.wishes set cooked_cook_id = :'ca_priv' where id = :'w1';
select tests.login_as(:'b');
select is((select wish -> 'cooked_cook_id' from public.feed_page() where kind = 'wish' and post_id = :'w1'), 'null'::jsonb, '做出來的紀錄朋友看不到：不給');
select tests.logout();

-- 從朋友的紀錄收進想做
select tests.login_as(:'b');
select is((select source_cook_id from public.add_wish(:'w3', '紅燒肉', null, null, null, :'ca')), :'ca'::uuid, '從朋友的紀錄收進想做');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, null, '%s')$$, private.uuid_v7(), :'ca_priv'), 'P0002', 'source_not_available', '朋友只有自己看的紀錄不能當來源');
select tests.logout();
select tests.login_as(:'d');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, null, '%s')$$, private.uuid_v7(), :'ca'), 'P0002', 'source_not_available', '陌生人的紀錄看不到');
select tests.logout();

---------------------------------------------------------------------------
-- 用了：可以挑看得到的朋友的紀錄
---------------------------------------------------------------------------
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on) values
  (:'cb1', :'b', :'vb', '鮑伯的菜', '2026-11-25');
select tests.login_as(:'b');
-- 2-21：用了只能挑自己的紀錄；以前挑過的朋友的紀錄照樣保留（下面用直接寫入的資料模擬舊資料）
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'cb1', :'ca')),
  '23514: source_invalid / not_found', '新加的用了不能是朋友的紀錄');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'cb1', :'cd1')),
  '23514: source_invalid / not_found', '陌生人的紀錄不能用');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'cb1', :'ca_priv')),
  '23514: source_invalid / not_found', '朋友只有自己看的紀錄不能用');
select tests.logout();
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cb1', 'uses', :'ca');
select tests.login_as(:'b');
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'cb1', :'ca'), '以前挑過的朋友紀錄，整份清單再送一次照樣收');
select is((select count(*)::int from public.cook_sources where cook_id = :'cb1' and kind = 'uses' and source_cook_id = :'ca'), 1, '以前挑過的朋友紀錄保留');
select is((select count(*)::int from public.cook_uses(:'cb1') where direction = 'uses' and cook_id = :'ca'), 1, 'cook_uses 列出朋友的紀錄');
select is((select author_id from public.cook_uses(:'cb1') where direction = 'uses' and cook_id = :'ca'), :'a'::uuid, 'cook_uses 帶來源的作者');
select tests.logout();

---------------------------------------------------------------------------
-- 接著做：草稿的檢查
---------------------------------------------------------------------------
select tests.login_as(:'b');
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "continue", "source_cook_id": "%s"}]')$$, :'cb1', :'ca', :'ca'), '草稿接著朋友的紀錄做（同一筆也可以同時用了）');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'cb1', :'cd1')),
  '23514: source_invalid / not_found', '看不到的紀錄會被拒絕');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'cb1', :'ca_priv')),
  '23514: source_invalid / not_found', '朋友只有自己看的紀錄會被拒絕');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}, {"kind": "continue", "source_cook_id": "%s"}]')$$, :'cb1', :'ca', :'ca2')),
  '23514: source_invalid / too_many', '只能接著一筆');
select is(tests.error_of(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'cb1', :'cb1')),
  '23514: source_invalid / self', '不能接著自己的紀錄');
select is((select count(*)::int from public.cook_sources where cook_id = :'cb1' and kind = 'continue'), 1, '被拒絕時來源沒被動');
select tests.logout();

-- 發佈：版本的第一筆決定 continued_from_cook_id 與場地
select tests.login_as(:'b');
select public.save_cook(:'cb1', null, '{"title": "我的紅燒肉"}', null, format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p1')::jsonb, null);
select is((select count(*)::int from public.cook_sources where cook_id = :'cb1' and kind = 'continue'), 1, 'p_sources 是 null：接著做沒被動');
select lives_ok(format($$select public.publish_cook('%s')$$, :'cb1'), '發佈');
select is((select continued_from_cook_id from public.versions where id = :'vb'), :'ca'::uuid, '版本記下接著誰做');
select is((select venue_user_id from public.versions where id = :'vb'), :'a'::uuid, '場地是起頭的人');
select is((select venue_user_id from public.posts where id = :'cb1'), :'a'::uuid, '動態的場地跟著');
select is((select count(*)::int from public.cook_sources where cook_id = :'cb1' and kind = 'uses' and source_cook_id = :'ca'), 1, '用了的來源照舊');
select is((select count(*)::int from public.cook_sources where cook_id = :'cb1' and kind = 'continue'), 1, '接著做的來源在');
select tests.logout();

select tests.login_as(:'a');
select is((select count(*)::int from public.cooks where id = :'cb1'), 1, '起頭的人看得到');
select is((select count(*)::int from public.feed_page() where post_id = :'cb1'), 1, '起頭的人的動態有這一筆');
select is((select count(*)::int from public.cook_uses(:'ca') where direction = 'used_in' and cook_id = :'cb1'), 1, '起頭的人的「用在」列出朋友的紀錄');
select tests.logout();
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'cb1'), 1, '起頭的人的朋友也看得到（場地）');
select tests.logout();
select tests.login_as(:'d');
select is((select count(*)::int from public.cooks where id = :'cb1'), 0, '陌生人看不到');
select tests.logout();

-- 同一個版本的第二筆：朋友的那筆記成收下，不改場地
insert into public.cooks (id, user_id, version_id, title, cooked_on) values (:'cb2', :'b', :'vb', '鮑伯的第二次', '2026-11-26');
select tests.login_as(:'b');
select public.save_cook(:'cb2', null, '{}', null, format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p2')::jsonb,
  format('[{"kind": "continue", "source_cook_id": "%s"}]', :'ca2')::jsonb);
select public.publish_cook(:'cb2');
select is((select kind from public.cook_sources where cook_id = :'cb2'), 'adopt', '接在已經有紀錄的版本後面：記成收下');
select is((select continued_from_cook_id from public.versions where id = :'vb'), :'ca'::uuid, '版本的出處沒變');
select tests.logout();

-- 發佈後接著做不能改：送進來的 continue 略過、原本的不會被拿掉
select tests.login_as(:'b');
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "continue", "source_cook_id": "%s"}]')$$,
  :'cb1', (select updated_at from public.cooks where id = :'cb1'), :'ca2'), '補寫時送 continue 不報錯');
select is((select source_cook_id from public.cook_sources where cook_id = :'cb1' and kind = 'continue'), :'ca'::uuid, '接著做的來源沒被改');
select tests.logout();

-- 有人接著做的紀錄不能真正刪除
select ok(private.cook_is_referenced(:'ca'), '有人接著做的紀錄算被參考（只能變墓碑）');
select ok(private.cook_is_referenced(:'ca2'), '有人收下的紀錄也算被參考');

-- 草稿放著的時候朋友不再看得到：發佈時拿掉，場地回到自己
insert into public.versions (id, user_id, venue_user_id) values (:'vb_new', :'b', null);
insert into public.cooks (id, user_id, version_id, title, cooked_on) values (:'cb3', :'b', :'vb_new', '鮑伯的新菜', '2026-11-27');
select tests.login_as(:'b');
select public.save_cook(:'cb3', null, '{}', null, format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p3')::jsonb,
  format('[{"kind": "continue", "source_cook_id": "%s"}]', :'ca')::jsonb);
select tests.logout();
-- 以前挑過的朋友的紀錄（2-21 起新加的只收自己的，這裡直接寫入模擬舊資料）
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cb3', 'uses', :'ca');
delete from public.friendships where user_low_id = least(:'a'::uuid, :'b'::uuid) and user_high_id = greatest(:'a'::uuid, :'b'::uuid);
select tests.login_as(:'b');
select lives_ok(format($$select public.publish_cook('%s')$$, :'cb3'), '來源看不到了，照樣能發佈');
select is((select count(*)::int from public.cook_sources where cook_id = :'cb3'), 0, '看不到的接著做與用了都拿掉');
select is((select venue_user_id from public.versions where id = :'vb_new'), :'b'::uuid, '沒有接著做：場地是自己');
select is((select continued_from_cook_id from public.versions where id = :'vb_new'), null, '沒有接著做：沒有出處');
select tests.logout();

-- 解除好友之後，已經發佈的接著做還在，補寫用了也不會因為舊來源擋下
select tests.login_as(:'b');
select lives_ok(format($$select public.update_cook('%s', '%s', '{"body": "改一下"}', null)$$,
  :'cb1', (select updated_at from public.cooks where id = :'cb1')), '解除好友後還能補寫');
select tests.logout();

select * from finish();
rollback;
