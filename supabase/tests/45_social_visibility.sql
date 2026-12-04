-- 可見範圍（02 I 節、04 ADR-16、16 第四節）：例子表的每一列，加上場地主人、封鎖、解除好友、刪除、墓碑、
-- 草稿、只有自己、分享的想做、留言與反應、公開身分、通知，以及動態跟著本體同步。
--
-- 例子：A 起頭，B 接著 A 做，D 接著 B 做，E 接著 D 做；C 是 A 的朋友，不認識 B、D、E。
-- 好友：A–B、B–D、D–E、A–C。F 和誰都不認識。G 接著 A 做，但不是 A 的好友（G 是 B 的好友）。
begin;
select plan(100);

create function tests.row_count(p_sql text)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on function tests.row_count(text) to authenticated;

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset
select tests.create_user('g@zhusha.test') as g \gset

-- 好友（寫入函式在 2-02、2-03；這裡直接寫資料）
create function pg_temp.befriend(p_x uuid, p_y uuid) returns void language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(p_x, p_y), greatest(p_x, p_y), 'accepted', p_x, 'invite', now());
$$;
select pg_temp.befriend(:'a', :'b');
select pg_temp.befriend(:'b', :'d');
select pg_temp.befriend(:'d', :'e');
select pg_temp.befriend(:'a', :'c');
select pg_temp.befriend(:'b', :'g');

-- 版本與場地：接著誰做，場地就是那個人（continue 的來源在 2-05；這裡直接寫算好的場地）
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb1 \gset
select private.uuid_v7() as vb2 \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as ve \gset
select private.uuid_v7() as vg \gset
select private.uuid_v7() as vc \gset
insert into public.versions (id, user_id, venue_user_id) values
  (:'va', :'a', :'a'),
  (:'vb1', :'b', :'a'),
  (:'vb2', :'b', :'b'),
  (:'vd', :'d', :'b'),
  (:'ve', :'e', :'d'),
  (:'vg', :'g', :'a'),
  (:'vc', :'c', :'a');

select private.uuid_v7() as a1 \gset
select private.uuid_v7() as b1 \gset
select private.uuid_v7() as b2 \gset
select private.uuid_v7() as d1 \gset
select private.uuid_v7() as e1 \gset
select private.uuid_v7() as g1 \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as a_draft \gset
select private.uuid_v7() as a_priv \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'a1', :'a', :'va', '紅燒肉', '2026-11-01', 'published', 'friends', now() - interval '5 days'),
  (:'b1', :'b', :'vb1', '紅燒肉', '2026-11-02', 'published', 'friends', now() - interval '4 days'),
  (:'b2', :'b', :'vb2', '滷蛋', '2026-11-02', 'published', 'friends', now() - interval '4 days'),
  (:'d1', :'d', :'vd', '紅燒肉', '2026-11-03', 'published', 'friends', now() - interval '3 days'),
  (:'e1', :'e', :'ve', '紅燒肉', '2026-11-04', 'published', 'friends', now() - interval '2 days'),
  (:'g1', :'g', :'vg', '紅燒肉', '2026-11-04', 'published', 'friends', now() - interval '2 days'),
  (:'c1', :'c', :'vc', '紅燒肉', '2026-11-04', 'published', 'friends', now() - interval '2 days'),
  (:'a_priv', :'a', :'va', '只給自己', '2026-11-05', 'published', 'private', now() - interval '1 day');
insert into public.cooks (id, user_id, title, cooked_on) values (:'a_draft', :'a', '草稿', '2026-11-06');

---------------------------------------------------------------------------
-- 動態跟著紀錄建立
---------------------------------------------------------------------------
select is((select count(*)::int from public.posts where kind = 'cook'), 8, '每一筆發佈的紀錄各有一則動態（草稿沒有）');
select is((select venue_user_id from public.posts where id = :'b1'), :'a'::uuid, '動態的場地抄自版本');
select is((select visibility from public.posts where id = :'a_priv'), 'private', '只有自己的紀錄，動態也是 private');

---------------------------------------------------------------------------
-- 關係的判斷
---------------------------------------------------------------------------
select is(private.is_friend(:'a', :'b'), true, 'is_friend：A 和 B 是好友');
select is(private.is_friend(:'b', :'a'), true, 'is_friend：雙向');
select is(private.is_friend(:'c', :'b'), false, 'is_friend：C 和 B 不是好友');
select is(private.is_friend_of_friend(:'c', :'b'), true, 'is_friend_of_friend：C 和 B 有共同好友 A');
select is(private.is_friend_of_friend(:'a', :'b'), false, 'is_friend_of_friend：已經是好友就不算');
select is(private.is_friend_of_friend(:'c', :'d'), false, 'is_friend_of_friend：C 和 D 離三層');
select is(private.identity_level(:'a', :'a'), 'self', 'identity_level：自己');
select is(private.identity_level(:'c', :'a'), 'named', 'identity_level：好友顯示名字');
select is(private.identity_level(:'c', :'b'), 'named', 'identity_level：朋友的朋友顯示名字');
select is(private.identity_level(:'c', :'d'), 'anonymous', 'identity_level：三層外是匿名節點');
select is(private.identity_level(:'a', :'d'), 'named', 'identity_level：A 和 D 是朋友的朋友');
select is(private.identity_level(:'a', :'e'), 'anonymous', 'identity_level：A 和 E 離三層');
select is(private.identity_level(:'a', null), 'anonymous', 'identity_level：刪除帳號的人是「一位使用者」');

---------------------------------------------------------------------------
-- 02 I 節例子表
---------------------------------------------------------------------------
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'a1'), 1, '例子 1：C 看得到 A 的紀錄（朋友）');
select is((select count(*)::int from public.cooks where id = :'b1'), 1, '例子 2：C 看得到 B 接著 A 做的紀錄（發生在 A 的場地）');
select is((select count(*)::int from public.posts where id = :'b1'), 1, '例子 2：C 看得到那則動態，所以能和 B 互動');
select is((select count(*)::int from public.cooks where id = :'b2'), 0, '例子 3：C 看不到 B 的其他紀錄（不是朋友）');
select is((select count(*)::int from public.posts where id = :'b2'), 0, '例子 3：B 的其他動態也看不到');
select is((select count(*)::int from public.cooks where id = :'d1'), 0, '例子 4：C 看不到 D 的紀錄（三層，也不在 C 進得去的場地）');
select is((select count(*)::int from public.user_identities where user_id = :'d'), 0, '例子 4：D 對 C 是匿名節點，讀不到名字');
select is((select count(*)::int from public.user_identities where user_id = :'b'), 1, '例子 2：C 讀得到 B 的名字（朋友的朋友）');
select tests.logout();

select tests.login_as(:'a');
select is((select count(*)::int from public.cooks where id = :'d1'), 1, '例子 5：A 看得到 D 的紀錄（發生在 B 的場地，A 是 B 的朋友）');
select is((select count(*)::int from public.user_identities where user_id = :'d'), 1, '例子 5：A 讀得到 D 的名字');
select is((select count(*)::int from public.cooks where id = :'e1'), 0, '例子 6：A 看不到 E 的紀錄（發生在 D 的場地）');
select is((select count(*)::int from public.user_identities where user_id = :'e'), 0, '例子 6：E 對 A 是匿名節點');
select tests.logout();

select tests.login_as(:'f');
select is((select count(*)::int from public.cooks where user_id <> :'f'), 0, '例子 7：沒有關係的人什麼紀錄都看不到');
select is((select count(*)::int from public.posts), 0, '例子 7：也看不到任何動態');
select is((select count(*)::int from public.user_identities where user_id <> :'f'), 0, '例子 7：也讀不到任何人的名字');
select tests.logout();

---------------------------------------------------------------------------
-- 場地主人、版本、照片
---------------------------------------------------------------------------
select tests.login_as(:'a');
select is((select count(*)::int from public.cooks where id = :'g1'), 1, '場地主人本人看得到在自己場地的紀錄（G 不是 A 的好友）');
select tests.logout();

select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'g1'), 1, '場地主人的朋友也看得到');
select is((select count(*)::int from public.versions where id = :'vb1'), 1, '看得到版本裡的紀錄，就讀得到那個版本');
select is((select count(*)::int from public.versions where id = :'vb2'), 0, '看不到任何一筆紀錄的版本讀不到');
select tests.logout();

select tests.login_as(:'b');
select is((select count(*)::int from public.versions where user_id = :'b'), 2, '本人讀得到自己的版本');
select tests.logout();

---------------------------------------------------------------------------
-- 草稿與只有自己
---------------------------------------------------------------------------
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id in (:'a_draft', :'a_priv')), 0, '好友看不到草稿與只有自己的紀錄');
select is((select count(*)::int from public.posts where id = :'a_priv'), 0, '只有自己的紀錄，動態好友也看不到');
select tests.logout();

select tests.login_as(:'a');
select is((select count(*)::int from public.cooks where id in (:'a_draft', :'a_priv')), 2, '作者看得到自己的草稿與只有自己');
select tests.logout();

---------------------------------------------------------------------------
-- 留言、反應、公開身分（同一個場地裡留言的人）
---------------------------------------------------------------------------
select private.uuid_v7() as cm_d \gset
select private.uuid_v7() as cm_a \gset
select private.uuid_v7() as cm_reply \gset
insert into public.comments (id, post_id, user_id, text) values
  (:'cm_d', :'b1', :'d', 'D 的留言'),
  (:'cm_a', :'b1', :'a', 'A 的留言');
insert into public.comments (id, post_id, user_id, parent_comment_id, text) values
  (:'cm_reply', :'b1', :'b', :'cm_d', 'B 回覆 D');
insert into public.reactions (user_id, post_id, kind) values
  (:'a', :'b1', 'yummy'),
  (:'d', :'b1', 'yummy'),
  (:'b', :'b1', 'fire');

select throws_ok(format($$insert into public.comments (id, post_id, user_id, parent_comment_id, text) values ('%s', '%s', '%s', '%s', 'x')$$,
  private.uuid_v7(), :'b1', :'a', :'cm_reply'), '23514', null, '回覆只能一層');
select throws_ok(format($$insert into public.comments (id, post_id, user_id, parent_comment_id, text) values ('%s', '%s', '%s', '%s', 'x')$$,
  private.uuid_v7(), :'a1', :'a', :'cm_d'), '23514', null, '回覆要在同一則動態');
select throws_ok(format($$insert into public.comments (id, post_id, user_id, text) values ('%s', '%s', '%s', %L)$$,
  private.uuid_v7(), :'b1', :'a', repeat('字', 501)), '22001', null, '留言超過 500 字');
select throws_ok(format($$insert into public.reactions (user_id, post_id, kind) values ('%s', '%s', 'yummy')$$, :'a', :'b1'),
  '23505', null, '同一種反應每人只能按一次');
select throws_ok(format($$insert into public.reactions (user_id, post_id, kind) values ('%s', '%s', 'like')$$, :'a', :'b1'),
  '23514', null, '反應只能是 24 種精選之一');

select tests.login_as(:'c');
select is((select count(*)::int from public.comments where post_id = :'b1'), 3, 'C 看得到 A 場地裡那則動態底下的留言');
select is((select count(*)::int from public.reactions where post_id = :'b1'), 3, 'C 看得到那則動態的反應');
select is((select count(*)::int from public.user_identities where user_id = :'d'), 1, 'D 在 C 看得到的動態底下留言，C 讀得到 D 的名字');
select is((select count(*)::int from public.comments where post_id = :'b2'), 0, '看不到的動態，留言也看不到');
select tests.logout();

select tests.login_as(:'f');
select is((select count(*)::int from public.comments), 0, '沒有關係的人看不到留言');
select is((select count(*)::int from public.reactions), 0, '沒有關係的人看不到反應');
select tests.logout();

-- 刪除的留言不給；回覆保留
update public.comments set deleted_at = now(), deleted_by = 'commenter' where id = :'cm_d';
select tests.login_as(:'c');
select is((select count(*)::int from public.comments where post_id = :'b1'), 2, '刪除的留言不給，回覆還在');
select is((select count(*)::int from public.user_identities where user_id = :'d'), 0, 'D 的留言刪掉後，C 讀不到 D 的名字');
select tests.logout();
update public.comments set deleted_at = null, deleted_by = null where id = :'cm_d';

---------------------------------------------------------------------------
-- 封鎖優先於所有規則
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count(*)::int from public.cooks where id = :'c1'), 1, '封鎖前：B 看得到 C 在 A 場地的紀錄');
select tests.logout();

-- C 封鎖 B（C 仍是 A 的好友，B 的紀錄仍在 A 的場地）
insert into public.blocks (user_id, blocked_user_id) values (:'c', :'b');
select is(private.is_blocked(:'b', :'c'), true, 'is_blocked：任一方封鎖都算');
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'b1'), 0, '封鎖：場地規則也打不開');
select is((select count(*)::int from public.posts where id = :'b1'), 0, '封鎖：動態看不到');
select is((select count(*)::int from public.user_identities where user_id = :'b'), 0, '封鎖：族譜裡是匿名節點');
select is((select count(*)::int from public.comments where user_id = :'b'), 0, '封鎖：對方在別處的留言看不到');
select is((select count(*)::int from public.reactions where user_id = :'b'), 0, '封鎖：對方按的反應看不到');
select is((select count(*)::int from public.cooks where id = :'a1'), 1, '封鎖 B 不影響看 A 自己的紀錄');
select is((select count(*)::int from public.blocks), 1, '封鎖的人讀得到自己的封鎖清單');
select tests.logout();

select tests.login_as(:'b');
select is((select count(*)::int from public.cooks where id = :'c1'), 0, '被封鎖的人也看不到封鎖他的人（就算紀錄在 B 的好友 A 的場地）');
select is((select count(*)::int from public.user_identities where user_id = :'c'), 0, '被封鎖的人讀不到封鎖他的人的名字');
select is((select count(*)::int from public.blocks), 0, '被封鎖的人不知道自己被封鎖');
select tests.logout();

-- 封鎖好友：就算好友關係還沒刪掉，也一律看不到
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'c');
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'a1'), 0, '封鎖好友：看不到對方的紀錄');
select is(private.identity_level(:'c', :'a'), 'anonymous', '封鎖好友：互相是匿名節點');
select tests.logout();
delete from public.blocks;

---------------------------------------------------------------------------
-- 解除好友：照新的關係重新判斷
---------------------------------------------------------------------------
delete from public.friendships where user_low_id = least(:'a'::uuid, :'c'::uuid) and user_high_id = greatest(:'a'::uuid, :'c'::uuid);
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id in (:'a1', :'b1', :'g1')), 0, '解除好友：A 的紀錄與 A 場地裡的紀錄都看不到');
select is((select count(*)::int from public.user_identities where user_id = :'a'), 0, '解除好友：A 變成匿名節點');
select tests.logout();
select pg_temp.befriend(:'a', :'c');

-- 還沒接受的好友邀請不算好友
update public.friendships set status = 'pending', accepted_at = null
  where user_low_id = least(:'a'::uuid, :'c'::uuid) and user_high_id = greatest(:'a'::uuid, :'c'::uuid);
select is(private.is_friend(:'a', :'c'), false, '還沒接受的好友邀請不算好友');
update public.friendships set status = 'accepted', accepted_at = now()
  where user_low_id = least(:'a'::uuid, :'c'::uuid) and user_high_id = greatest(:'a'::uuid, :'c'::uuid);

---------------------------------------------------------------------------
-- 刪除與墓碑
---------------------------------------------------------------------------
update public.cooks set deleted_at = now() where id = :'b1';
select is((select deleted_at is not null from public.posts where id = :'b1'), true, '軟刪除：動態跟著隱藏');
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'b1'), 0, '軟刪除：別人看不到');
select is((select count(*)::int from public.comments where post_id = :'b1'), 0, '軟刪除：底下的留言也看不到');
select tests.logout();
select tests.login_as(:'b');
select is((select count(*)::int from public.cooks where id = :'b1'), 1, '軟刪除：作者還讀得到（最近刪除）');
select tests.logout();

update public.cooks set deleted_at = null where id = :'b1';
select is((select deleted_at from public.posts where id = :'b1'), null, '復原：動態跟著回來');

-- 墓碑：清掉菜名與內容，動態連同留言、反應一起刪
update public.cooks set deleted_at = now(), title = '', body = null, purged_at = now() where id = :'b1';
select is((select count(*)::int from public.posts where id = :'b1'), 0, '墓碑：動態刪除');
select is((select count(*)::int from public.comments where post_id = :'b1'), 0, '墓碑：留言一起刪');
select is((select count(*)::int from public.reactions where post_id = :'b1'), 0, '墓碑：反應一起刪');
select tests.login_as(:'c');
select is((select count(*)::int from public.cooks where id = :'b1'), 0, '墓碑：別人讀不到');
select tests.logout();

-- 真正刪除：動態跟著刪
delete from public.cooks where id = :'e1';
select is((select count(*)::int from public.posts where id = :'e1'), 0, '真正刪除：動態跟著刪');

---------------------------------------------------------------------------
-- 動態跟著版本與可見範圍更新
---------------------------------------------------------------------------
update public.versions set venue_user_id = :'b' where id = :'vg';
select is((select venue_user_id from public.posts where id = :'g1'), :'b'::uuid, '版本的場地改了，動態跟著改');
update public.cooks set visibility = 'private' where id = :'a1';
select is((select visibility from public.posts where id = :'a1'), 'private', '改成只有自己，動態跟著改');
select tests.login_as(:'c');
select is((select count(*)::int from public.posts where id = :'a1'), 0, '改成只有自己後好友看不到動態');
select tests.logout();
update public.cooks set visibility = 'friends' where id = :'a1';

---------------------------------------------------------------------------
-- 分享出去的想做
---------------------------------------------------------------------------
select private.uuid_v7() as w_shared \gset
select private.uuid_v7() as w_private \gset
insert into public.wishes (id, user_id, title, shared_to_feed) values
  (:'w_shared', :'a', '鹹酥雞', true),
  (:'w_private', :'a', '蔥油餅', false);
select is((select kind from public.posts where id = :'w_shared'), 'wish', '分享出去的想做有一則動態');
select is((select count(*)::int from public.posts where id = :'w_private'), 0, '沒分享的想做沒有動態');

select tests.login_as(:'c');
select is((select count(*)::int from public.wishes where user_id = :'a'), 0, '想做這張表只有本人讀得到（朋友經 feed_page 拿分享出去的）');
select is((select count(*)::int from public.posts where id = :'w_shared'), 1, '好友看得到想做的動態');
select tests.logout();

select tests.login_as(:'d');
select is((select count(*)::int from public.wishes where id = :'w_shared'), 0, '想做的場地是作者自己：朋友的朋友看不到');
select tests.logout();

insert into public.comments (id, post_id, user_id, text) values (private.uuid_v7(), :'w_shared', :'c', '我也想吃');
update public.wishes set shared_to_feed = false where id = :'w_shared';
select is((select visibility from public.posts where id = :'w_shared'), 'private', '取消分享：動態改成 private');
select is((select count(*)::int from public.comments where post_id = :'w_shared'), 1, '取消分享：留言保留');
select tests.login_as(:'c');
select is((select count(*)::int from public.posts where id = :'w_shared' and visibility = 'friends'), 0, '取消分享：動態對好友隱藏');
select tests.logout();

---------------------------------------------------------------------------
-- 好友、封鎖、通知：只有當事人
---------------------------------------------------------------------------
select tests.login_as(:'c');
select is((select count(*)::int from public.friendships), 1, '只讀得到自己的好友關係');
select tests.logout();

insert into public.notifications (user_id, type, actor_ids, post_id) values
  (:'a', 'comment', array[:'c'::uuid], :'a1'),
  (:'b', 'friend_request', array[:'g'::uuid], null);
select tests.login_as(:'a');
select is((select count(*)::int from public.notifications), 1, '只讀得到自己的通知');
select is(tests.row_count('update public.notifications set read_at = now()'), 1, '可以把自己的通知標成已讀');
select throws_ok('update public.notifications set type = ''comment_reply''', '42501', null, '通知只能改已讀');
select is(tests.row_count(format($$delete from public.notifications where user_id = '%s'$$, :'b')), 0, '刪不到別人的通知');
select tests.logout();

---------------------------------------------------------------------------
-- App 不能直接寫
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok(format($$insert into public.friendships (user_low_id, user_high_id, status, requested_by, via) values ('%s', '%s', 'pending', '%s', 'friend_code')$$,
  least(:'a'::uuid, :'f'::uuid), greatest(:'a'::uuid, :'f'::uuid), :'a'), '42501', null, '不能直接加好友');
select throws_ok(format($$insert into public.blocks (user_id, blocked_user_id) values ('%s', '%s')$$, :'a', :'f'), '42501', null, '不能直接封鎖');
select throws_ok(format($$insert into public.comments (id, post_id, user_id, text) values ('%s', '%s', '%s', 'x')$$, private.uuid_v7(), :'a1', :'a'),
  '42501', null, '不能直接留言');
select throws_ok(format($$insert into public.reactions (user_id, post_id, kind) values ('%s', '%s', 'wow')$$, :'a', :'a1'), '42501', null, '不能直接按反應');
select throws_ok(format($$update public.posts set visibility = 'friends' where id = '%s'$$, :'a1'), '42501', null, '不能直接改動態');
select tests.logout();

select * from finish();
rollback;
