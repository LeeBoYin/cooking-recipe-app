-- 草稿 30 天沒修改就自動刪除（02 A〈草稿的期限〉、16〈每日維護〉）
begin;
select plan(16);

select tests.create_user('alice@zhusha.test') as alice \gset
select private.uuid_v7() as v_stale \gset
select private.uuid_v7() as v_shared \gset
select private.uuid_v7() as c_stale \gset
select private.uuid_v7() as c_edge \gset
select private.uuid_v7() as c_almost \gset
select private.uuid_v7() as c_edited \gset
select private.uuid_v7() as c_shared_draft \gset
select private.uuid_v7() as c_published \gset
select private.uuid_v7() as p_stale \gset

select is((select draft_retention_days from public.app_config), 30, '預設保留 30 天');
select cmp_ok((select draft_expiry_not_before from public.app_config), '>', now() + interval '13 days',
  '功能上線後至少 14 天才開始刪');

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', :'p_stale', s)
from (values (''), ('_feed'), ('_thumb')) x (s);
insert into public.versions (id, user_id) values (:'v_stale', :'alice'), (:'v_shared', :'alice');
insert into public.cooks (id, user_id, version_id, title, cooked_on, updated_at) values
  (:'c_stale', :'alice', :'v_stale', '放了很久', '2026-01-01', now() - interval '31 days'),
  (:'c_edge', :'alice', null, '剛好 30 天', '2026-01-01', now() - interval '30 days'),
  (:'c_almost', :'alice', null, '差一分鐘', '2026-01-01', now() - interval '30 days' + interval '1 minute'),
  (:'c_edited', :'alice', null, '改過的', '2026-01-01', now() - interval '60 days'),
  (:'c_shared_draft', :'alice', :'v_shared', '接在舊版本的草稿', '2026-01-01', now() - interval '40 days');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, updated_at) values
  (:'c_published', :'alice', :'v_shared', '已發佈的', '2026-01-02', 'published', now() - interval '90 days', now() - interval '90 days');
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p_stale', :'alice', 'cook', :'c_stale', 0, format('users/%s/%s.webp', :'alice', :'p_stale'), format('users/%s/%s_feed.webp', :'alice', :'p_stale'), format('users/%s/%s_thumb.webp', :'alice', :'p_stale'), 100, 100);
-- 改了內容：updated_at 由觸發器重設成現在
update public.cooks set title = '剛改過' where id = :'c_edited';

-- 上線 14 天內：什麼都不刪
select is(private.purge_stale_drafts(), 0, '還沒到開始刪的時間：一筆都不刪');
select is((select count(*)::int from public.cooks where id in (:'c_stale', :'c_edge')), 2, '過期的草稿還在');

update public.app_config set draft_expiry_not_before = now() - interval '1 minute';
select lives_ok($$select private.run_daily_maintenance()$$, '每日維護可以跑');
select is((select count(*)::int from public.error_logs where kind = 'daily_maintenance_ok'), 1, '每一步都成功');

select is((select count(*)::int from public.cooks where id = :'c_stale'), 0, '超過 30 天的草稿刪掉');
select is((select count(*)::int from public.photos where owner_id = :'c_stale'), 0, '照片資料列一起刪');
select is((select count(*)::int from public.versions where id = :'v_stale'), 0, '版本空了就一起刪');
select is((select count(*)::int from public.cooks where id = :'c_edge'), 0, '剛好滿 30 天：刪掉');
select is((select count(*)::int from public.cooks where id = :'c_almost'), 1, '還差一分鐘：留著');
select is((select count(*)::int from public.cooks where id = :'c_edited'), 1, '改過就重新算');
select is((select count(*)::int from public.cooks where id = :'c_shared_draft'), 0, '接在舊版本的草稿照樣刪');
select is((select count(*)::int from public.cooks where id = :'c_published'), 1, '已發佈的不動');
select is((select count(*)::int from public.versions where id = :'v_shared'), 1, '版本還有紀錄就留著');

select tests.login_as(:'alice');
select is((select draft_retention_days from public.draft_expiry()), 30, '登入的人讀得到期限');

select * from finish();
rollback;
