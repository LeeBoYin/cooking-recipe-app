-- 版本與紀錄：只有本人、草稿、只有自己、軟刪除、檢查約束（16 第三、四節）
-- 階段一沒有好友，所以發佈的紀錄、friends 的紀錄別人也看不到；階段二加好友規則時這裡要補上關係的列。
begin;
select plan(39);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select id as dish from public.dishes where origin = 'dictionary' and not deprecated order by id limit 1 \gset

select private.uuid_v7() as va \gset
select private.uuid_v7() as va2 \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as c_priv \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_del \gset
select private.uuid_v7() as c_bob \gset

insert into public.versions (id, user_id, dish_id, dish_matched_by) values
  (:'va', :'alice', :'dish', 'dictionary'),
  (:'vb', :'bob', null, null);
insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, visibility, published_at, deleted_at) values
  (:'c_pub', :'alice', :'va', '紅燒肉', '先炒糖色', '2026-11-20', 'published', 'friends', now(), null),
  (:'c_priv', :'alice', :'va', '只給自己的', null, '2026-11-21', 'published', 'private', now(), null),
  (:'c_draft', :'alice', null, '', null, '2026-11-22', 'draft', 'friends', null, null),
  (:'c_del', :'alice', :'va', '刪掉的', null, '2026-11-23', 'published', 'friends', now(), now()),
  (:'c_bob', :'bob', :'vb', '鮑伯的菜', null, '2026-11-20', 'published', 'friends', now(), null);

---------------------------------------------------------------------------
-- 只有本人
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.versions), 1, '只看得到自己的版本');
select is((select count(*)::int from public.cooks), 4, '看得到自己的紀錄：已發佈、只有自己、草稿、最近刪除');
select is((select count(*)::int from public.cooks where id = :'c_bob'), 0, '看不到別人的紀錄（階段一沒有好友）');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from public.cooks), 1, '另一個人只看得到自己的紀錄');
select is((select count(*)::int from public.cooks where id = :'c_pub'), 0, '發佈、friends 的紀錄別人也看不到');
select is((select count(*)::int from public.versions where id = :'va'), 0, '別人的版本看不到');
select tests.logout();

---------------------------------------------------------------------------
-- 草稿與只有自己：只有作者
---------------------------------------------------------------------------
select tests.login_as(:'bob');
select is((select count(*)::int from public.cooks where id in (:'c_draft', :'c_priv')), 0, '草稿與 private 的紀錄別人看不到');
select tests.logout();

select tests.login_as(:'alice');
select is((select count(*)::int from public.cooks where id in (:'c_draft', :'c_priv')), 2, '作者看得到自己的草稿與 private');
select is(private.can_view_cook((select auth.uid()), :'c_draft'), true, 'can_view_cook：作者看得到草稿');
select is(private.can_view_cook((select auth.uid()), :'c_bob'), false, 'can_view_cook：看不到別人的');
select is(private.can_view_cook(null, :'c_pub'), false, 'can_view_cook：沒登入看不到');
select tests.logout();

---------------------------------------------------------------------------
-- 軟刪除：作者還讀得到（最近刪除）、別人讀不到
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.cooks where deleted_at is not null), 1, '作者讀得到最近刪除的紀錄');
select tests.logout();
select tests.login_as(:'bob');
select is((select count(*)::int from public.cooks where id = :'c_del'), 0, '別人讀不到軟刪除的紀錄');
select tests.logout();

---------------------------------------------------------------------------
-- App 不能直接寫版本與紀錄；匿名什麼都讀不到
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok(format($$insert into public.cooks (id, user_id, title, cooked_on) values ('%s', '%s', 'x', '2026-11-24')$$, private.uuid_v7(), :'alice'),
  '42501', null, '不能直接新增紀錄');
select throws_ok(format($$update public.cooks set title = '改' where id = '%s'$$, :'c_pub'), '42501', null, '不能直接修改紀錄');
select throws_ok(format($$delete from public.cooks where id = '%s'$$, :'c_pub'), '42501', null, '不能直接刪除紀錄');
select throws_ok(format($$insert into public.versions (id, user_id) values ('%s', '%s')$$, private.uuid_v7(), :'alice'),
  '42501', null, '不能直接新增版本');
select throws_ok(format($$update public.versions set label = '改' where id = '%s'$$, :'va'), '42501', null, '不能直接修改版本（包含標星）');
select throws_ok(format($$delete from public.versions where id = '%s'$$, :'va'), '42501', null, '不能直接刪除版本');
select tests.logout();

set local role anon;
select throws_ok($$select * from public.cooks$$, '42501', null, '匿名不能讀紀錄');
select throws_ok($$select * from public.versions$$, '42501', null, '匿名不能讀版本');
reset role;

---------------------------------------------------------------------------
-- 紀錄的檢查約束
---------------------------------------------------------------------------
select throws_ok(format($$insert into public.cooks (id, user_id, version_id, title, cooked_on, status) values ('%s', '%s', '%s', '沒時間', '2026-11-24', 'published')$$,
  private.uuid_v7(), :'alice', :'va'), '23514', null, '發佈的一定有 published_at');
select throws_ok(format($$insert into public.cooks (id, user_id, title, cooked_on, status, published_at) values ('%s', '%s', '沒版本', '2026-11-24', 'published', now())$$,
  private.uuid_v7(), :'alice'), '23514', null, '發佈的一定接在某個版本');
select throws_ok(format($$insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values ('%s', '%s', '%s', '  ', '2026-11-24', 'published', now())$$,
  private.uuid_v7(), :'alice', :'va'), '23514', null, '發佈的一定有菜名');
select lives_ok(format($$insert into public.cooks (id, user_id, cooked_on) values ('%s', '%s', '2026-11-24')$$, private.uuid_v7(), :'alice'),
  '草稿可以還沒有菜名與版本');
select throws_ok(format($$insert into public.cooks (id, user_id, version_id, title, cooked_on) values ('%s', '%s', '%s', 'x', '2026-11-24')$$,
  private.uuid_v7(), :'alice', :'vb'), '23514', null, '紀錄不能接在別人的版本後面');
select throws_ok(format($$insert into public.cooks (id, user_id, title, cooked_on) values ('%s', '%s', %L, '2026-11-24')$$,
  private.uuid_v7(), :'alice', repeat('菜', 41)), '22001', null, '菜名超過 40 字');
select throws_ok(format($$insert into public.cooks (id, user_id, title, body, cooked_on) values ('%s', '%s', 'x', %L, '2026-11-24')$$,
  private.uuid_v7(), :'alice', repeat('字', 3001)), '22001', null, '做法和心得超過 3,000 字');
select throws_ok(format($$update public.cooks set user_id = '%s' where id = '%s'$$, :'bob', :'c_pub'), '23514', null, '紀錄的作者不能換人');
select throws_ok(format($$update public.cooks set purged_at = now() where id = '%s'$$, :'c_pub'), '23514', null, '墓碑要清掉菜名與內容');

---------------------------------------------------------------------------
-- 版本的檢查約束
---------------------------------------------------------------------------
select throws_ok(format($$insert into public.versions (id, user_id, dish_id) values ('%s', '%s', '%s')$$, private.uuid_v7(), :'alice', :'dish'),
  '23514', null, '有 dish_id 就要記是誰對的');
select throws_ok(format($$insert into public.versions (id, user_id, branched_from_version_id) values ('%s', '%s', '%s')$$, private.uuid_v7(), :'alice', :'va'),
  '23514', null, '另開的版本一定要有名字');
select lives_ok(format($$insert into public.versions (id, user_id, label, branched_from_version_id) values ('%s', '%s', '快速版', '%s')$$, :'va2', :'alice', :'va'),
  '另開的版本從自己的版本開出來');
select throws_ok(format($$insert into public.versions (id, user_id, label, branched_from_version_id) values ('%s', '%s', '再開', '%s')$$, private.uuid_v7(), :'alice', :'va2'),
  '23514', null, '不能從另開的版本再開（一律指向最早那個）');
select throws_ok(format($$insert into public.versions (id, user_id, label, branched_from_version_id) values ('%s', '%s', '偷開', '%s')$$, private.uuid_v7(), :'bob', :'va'),
  '23514', null, '不能從別人的版本開出來');
select throws_ok(format($$update public.versions set starred_cook_id = '%s' where id = '%s'$$, :'c_bob', :'va'),
  '23514', null, '標星的紀錄要屬於這個版本');
select throws_ok(format($$insert into public.versions (id, user_id, label) values ('%s', '%s', %L)$$, private.uuid_v7(), :'alice', repeat('名', 21)),
  '22001', null, '版本名稱超過 20 字');
select lives_ok(format($$update public.versions set starred_cook_id = '%s' where id = '%s'$$, :'c_pub', :'va'), '標自己版本裡的紀錄');
select throws_ok(format($$delete from public.versions where id = '%s'$$, :'va'), '23503', null, '有紀錄的版本不能刪');

select * from finish();
rollback;
