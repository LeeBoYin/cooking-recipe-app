-- 2-140 公開分享頁：share_links、enable_public_share、stop_public_share、set_share_preview、
-- public_cook、public_cook_og、預覽圖的 Storage 與清理（02 L〈公開分享頁〉、04 ADR-07）
-- A 是作者；B、C 是 A 的好友；A 封鎖了 X。
begin;
select plan(106);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('x@zhusha.test') as x \gset
update public.user_identities set display_name = '作者阿安' where user_id = :'a';
update public.user_identities set display_name = '好友小寶' where user_id = :'b';
update public.user_identities set display_name = '好友小青' where user_id = :'c';
update public.user_identities set display_name = '封鎖的人' where user_id = :'x';
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'x');

create function pg_temp.make_cook(p_user uuid, p_title text, p_visibility text default 'friends', p_status text default 'published')
returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, subtitle, body, cooked_on, status, visibility, published_at)
    values (v_cook, p_user, v_ver, p_title, '副標題', '這次少放糖', '2026-12-20', p_status, p_visibility,
            case when p_status = 'published' then now() end);
  return v_cook;
end;
$$;
create function pg_temp.add_photo(p_user uuid, p_owner_type text, p_owner uuid, p_sort integer) returns uuid language plpgsql as $$
declare
  v_id uuid := private.uuid_v7();
  v_base text := 'users/' || p_user || case p_owner_type when 'avatar' then '/avatar/' else '/' end || v_id;
  v_avatar boolean := p_owner_type = 'avatar';
begin
  insert into storage.objects (bucket_id, name)
    select 'photos', n from unnest(case when v_avatar then array[v_base || '.webp']
      else array[v_base || '.webp', v_base || '_feed.webp', v_base || '_thumb.webp'] end) n;
  insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height, sort_order)
    values (v_id, p_user, p_owner_type, p_owner, v_base || '.webp',
      v_base || case when v_avatar then '.webp' else '_feed.webp' end,
      v_base || case when v_avatar then '.webp' else '_thumb.webp' end, 800, 1000, p_sort);
  return v_id;
end;
$$;

select pg_temp.make_cook(:'a', '三杯雞') as cook \gset
select pg_temp.make_cook(:'a', '以前的三杯雞') as older \gset
select pg_temp.make_cook(:'a', '私房菜', 'private') as hidden \gset
select pg_temp.make_cook(:'a', '草稿', 'friends', 'draft') as draft \gset
select pg_temp.make_cook(:'b', '小寶的祕密三杯雞') as bcook \gset
select pg_temp.add_photo(:'a', 'cook', :'cook', 1) as p2 \gset
select pg_temp.add_photo(:'a', 'cook', :'cook', 0) as p1 \gset
select pg_temp.add_photo(:'a', 'avatar', :'a', 0) as av \gset

---------------------------------------------------------------------------
-- 公開
---------------------------------------------------------------------------
select tests.login_as(:'b');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'cook'), 'P0002', 'cook_not_found', '不是作者不能公開（看得到也不行）');
select tests.logout();

select tests.login_as(:'a');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'draft'), '23514', 'cook_not_shareable', '草稿不能公開');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'hidden'), '23514', 'cook_not_shareable', '只有自己的不能公開');
select throws_ok(format($$select public.enable_public_share('%s')$$, private.uuid_v7()), 'P0002', 'cook_not_found', '不存在的紀錄');
select throws_ok(format($$insert into public.share_links (user_id, cook_id) values ('%s', '%s')$$, :'a', :'cook'), '42501', null, '不能直接寫表');
select token as t1 from public.enable_public_share(:'cook') \gset
select matches(:'t1'::text, '^[A-Za-z0-9_-]{22}$', 'token 是 128 bits 的隨機字串');
select is((select token from public.enable_public_share(:'cook')), :'t1', '已經公開時回同一條');
select is((select count(*)::int from public.share_links), 1, '不會產生第二條；作者讀得到自己的連結');
select throws_ok($$update public.share_links set revoked_at = null$$, '42501', null, '不能直接改表');
select throws_ok($$delete from public.share_links$$, '42501', null, '不能直接刪');
select tests.logout();
select throws_ok(format($$insert into public.share_links (user_id, cook_id) values ('%s', '%s')$$, :'a', :'cook'), '23505', null, '一筆紀錄最多一條有效的');

select tests.login_as(:'b');
select is((select count(*)::int from public.share_links), 0, '好友讀不到作者的連結');
select throws_ok(format($$select public.public_cook('%s')$$, :'t1'), '42501', null, '登入的人不能直接呼叫 public_cook');
select throws_ok(format($$select public.public_cook_og('%s')$$, :'t1'), '42501', null, '也不能呼叫 public_cook_og');
select throws_ok('select public.list_stale_share_previews()', '42501', null, '也不能呼叫清理的函式');
select tests.logout();

---------------------------------------------------------------------------
-- 沒登入
---------------------------------------------------------------------------
set local role anon;
select throws_ok('select * from public.share_links', '42501', null, '沒登入不能讀表');
select throws_ok(format($$select public.public_cook('%s')$$, :'t1'), '42501', null, '沒登入不能呼叫 public_cook');
select throws_ok(format($$select public.public_cook_og('%s')$$, :'t1'), '42501', null, '沒登入不能呼叫 public_cook_og');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'cook'), '42501', null, '沒登入不能公開');
select throws_ok(format($$select public.stop_public_share('%s')$$, :'cook'), '42501', null, '沒登入不能停止');
select throws_ok(format($$select public.set_share_preview('%s', '%s')$$, :'cook', :'p1'), '42501', null, '沒登入不能換預覽圖');
reset role;

---------------------------------------------------------------------------
-- 訪客看得到什麼（service_role 呼叫）
---------------------------------------------------------------------------
select private.uuid_v7() as anc \gset
insert into public.ancestors (id, key, url, kind, title, thumbnail_url, site_name, domain, embeddable, fetch_status)
  values (:'anc', 'test:three-cup', 'https://example.com/chicken', 'video', '阿基師三杯雞', 'https://example.com/t.jpg', '例子', 'example.com', true, 'ok');
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'cook', 'ancestor', :'anc');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cook', 'continue', :'older');
insert into public.reactions (user_id, post_id, kind) values
  (:'b', :'cook', 'yummy'), (:'b', :'cook', 'fire'), (:'c', :'cook', 'yummy'), (:'x', :'cook', 'yummy');
insert into public.comments (id, post_id, user_id, text) values
  (private.uuid_v7(), :'cook', :'b', '留言的祕密內容'), (private.uuid_v7(), :'cook', :'x', '封鎖的人的留言');
insert into public.comments (id, post_id, user_id, text, deleted_at, deleted_by) values
  (private.uuid_v7(), :'cook', :'c', '刪掉的留言', now(), 'commenter');

set local role service_role;
select throws_ok('select * from public.share_links', '42501', null, 'share 函式也只能經資料庫函式讀');
select public.public_cook(:'t1') as page \gset
select public.public_cook_og(:'t1') as og \gset
reset role;
select set_eq(format($$select jsonb_object_keys('%s'::jsonb)$$, replace(:'page', '''', '''''')),
  array['title', 'subtitle', 'cooked_on', 'body', 'author_name', 'author_avatar_path', 'photos', 'references',
        'continues_friend', 'reactor_count', 'comment_count'], '公開頁只有白名單上的欄位');
select is(:'page'::jsonb ->> 'title', '三杯雞', '菜名');
select is(:'page'::jsonb ->> 'subtitle', '副標題', '副標題');
select is(:'page'::jsonb ->> 'body', '這次少放糖', '心得');
select is(:'page'::jsonb ->> 'cooked_on', '2026-12-20', '做的日期');
select is(:'page'::jsonb ->> 'author_name', '作者阿安', '作者的名字');
select is(:'page'::jsonb ->> 'author_avatar_path', format('users/%s/avatar/%s.webp', :'a', :'av'), '作者的大頭貼');
select is(:'page'::jsonb -> 'photos', jsonb_build_array(
  jsonb_build_object('path', format('users/%s/%s_feed.webp', :'a', :'p1'), 'width', 800, 'height', 1000),
  jsonb_build_object('path', format('users/%s/%s_feed.webp', :'a', :'p2'), 'width', 800, 'height', 1000)),
  '全部的照片、照順序、用 1080px 的尺寸');
select is(:'page'::jsonb -> 'references', jsonb_build_array(jsonb_build_object(
  'url', 'https://example.com/chicken', 'kind', 'video', 'title', '阿基師三杯雞', 'thumbnail_url', 'https://example.com/t.jpg',
  'site_name', '例子', 'domain', 'example.com', 'embeddable', true)), '外面的參考資料，不帶 ID');
select is(:'page'::jsonb -> 'continues_friend', 'false'::jsonb, '接著自己之前的不顯示');
select is(:'page'::jsonb -> 'reactor_count', '2'::jsonb, '反應算人數（一個人按兩種算一個），封鎖的人不算');
select is(:'page'::jsonb -> 'comment_count', '1'::jsonb, '留言不算刪除的與封鎖的人的');

-- 接著朋友的
delete from public.cook_sources where cook_id = :'cook' and kind = 'continue';
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cook', 'continue', :'bcook');
select is(public.public_cook(:'t1') -> 'continues_friend', 'true'::jsonb, '接著朋友的只說有');
select is((select count(*)::int from unnest(array['小寶', '小青', '封鎖的人', '祕密', '以前的三杯雞',
    :'cook', :'older', :'bcook', :'b', :'c', :'x', :'t1', 'yummy']) s
  where strpos(public.public_cook(:'t1')::text || public.public_cook_og(:'t1')::text, s) > 0), 0,
  '不含留言、反應的人與種類、朋友的名字與紀錄、紀錄 ID、token');

select set_eq(format($$select jsonb_object_keys('%s'::jsonb)$$, replace(:'og', '''', '''''')),
  array['title', 'subtitle', 'body', 'author_name', 'image_id', 'image_path'], '預覽卡片的欄位');
select is(:'og'::jsonb ->> 'image_id', null, '還沒有預覽圖');
select is(:'og'::jsonb ->> 'image_path', null, '沒有圖就沒有路徑');
select is(public.public_cook('AAAAAAAAAAAAAAAAAAAAAA'), null, '不存在的 token');
select is(public.public_cook(null), null, '沒有 token');

-- 顯示的是現在的內容
update public.cooks set title = '改過的三杯雞' where id = :'cook';
select is(public.public_cook(:'t1') ->> 'title', '改過的三杯雞', '改了內容，公開頁跟著改');
select isnt((select id from public.share_links where token = :'t1' and revoked_at is null), null, '改內容不會停止公開');

---------------------------------------------------------------------------
-- 從公開頁回到 App（open_share_link）
---------------------------------------------------------------------------
select tests.create_user('s@zhusha.test') as s \gset
select tests.login_as(:'a');
select is(public.open_share_link(:'t1'), :'cook'::uuid, '作者拿得到紀錄 ID');
select tests.logout();
select tests.login_as(:'b');
select is(public.open_share_link(:'t1'), :'cook'::uuid, '看得到這筆的好友拿得到紀錄 ID');
select is(public.open_share_link('AAAAAAAAAAAAAAAAAAAAAA'), null, '不存在的 token');
select is(public.open_share_link(null), null, '沒有 token');
select tests.logout();
select tests.login_as(:'s');
select is(public.open_share_link(:'t1'), null, '不是好友的人拿不到，即使有連結');
select tests.logout();
select tests.login_as(:'x');
select is(public.open_share_link(:'t1'), null, '被封鎖的人拿不到');
select tests.logout();
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'c');
select tests.login_as(:'c');
select is(public.open_share_link(:'t1'), null, '原本是好友、被封鎖後也拿不到');
select tests.logout();
delete from public.blocks where user_id = :'a' and blocked_user_id = :'c';
set local role anon;
select throws_ok(format($$select public.open_share_link('%s')$$, :'t1'), '42501', null, '沒登入不能呼叫 open_share_link');
reset role;

---------------------------------------------------------------------------
-- 預覽圖
---------------------------------------------------------------------------
select private.uuid_v7() as og1 \gset
select private.uuid_v7() as og2 \gset
select is((select public from storage.buckets where id = 'share-previews'), false, 'bucket 是私有的');
select is((select allowed_mime_types from storage.buckets where id = 'share-previews'), array['image/jpeg'], '只收 JPEG');

select tests.login_as(:'a');
select throws_ok(format($$select public.set_share_preview('%s', '%s')$$, :'cook', :'og1'), '23514', 'preview_missing', '檔案還沒傳不能記');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg')$$, :'a', :'og1'), '可以上傳到自己的前綴');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg')$$, :'a', :'og2'), '第二張');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg')$$, :'b', :'og1'), '42501', null, '不能上傳到別人的前綴');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/x.jpg')$$, :'a'), '42501', null, '路徑格式不對一律拒絕');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg/x')$$, :'a', :'og1'), '42501', null, '不能多一層');
select is((select count(*)::int from storage.objects where bucket_id = 'share-previews'), 0, '自己也不能直接讀');
select lives_ok(format($$select public.set_share_preview('%s', '%s')$$, :'cook', :'og1'), '記下預覽圖');
select throws_ok(format($$select public.set_share_preview('%s', '%s')$$, :'older', :'og1'), 'P0002', 'share_not_found', '沒公開的紀錄不能設');
select tests.logout();
select is(public.public_cook_og(:'t1') ->> 'image_id', :'og1', '回預覽圖的 ID');
select is(public.public_cook_og(:'t1') ->> 'image_path', format('%s/%s.jpg', :'a', :'og1'), '回預覽圖的路徑');

select tests.login_as(:'a');
select lives_ok(format($$select public.set_share_preview('%s', null)$$, :'cook'), '可以把預覽圖拿掉');
select is((select og_image_id from public.share_links where token = :'t1'), null, '拿掉後用預設的分享圖');
select public.set_share_preview(:'cook', :'og1');
select tests.logout();

select tests.login_as(:'b');
select throws_ok(format($$select public.set_share_preview('%s', null)$$, :'cook'), 'P0002', 'share_not_found', '別人不能拿掉作者的預覽圖');
select throws_ok(format($$select public.set_share_preview('%s', '%s')$$, :'cook', :'og1'), '23514', 'preview_missing', '別人不能用作者的圖');
insert into storage.objects (bucket_id, name) values ('share-previews', format('%s/%s.jpg', :'b', :'og2'));
select throws_ok(format($$select public.set_share_preview('%s', '%s')$$, :'cook', :'og2'), 'P0002', 'share_not_found', '別人不能換作者的預覽圖');
select is((select count(*)::int from storage.objects where bucket_id = 'share-previews'), 0, '別人讀不到');
select tests.logout();
set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'share-previews'), 0, '沒登入讀不到');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg')$$, :'a', :'p1'), '42501', null, '沒登入不能上傳');
reset role;

-- 清理
select is((select count(*)::int from public.list_stale_share_previews()), 0, '剛上傳的不動');
update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'share-previews';
select set_eq('select public.list_stale_share_previews()',
  array[format('%s/%s.jpg', :'a', :'og2'), format('%s/%s.jpg', :'b', :'og2')], '沒在用的列出來，公開中的留著');

---------------------------------------------------------------------------
-- 停止公開
---------------------------------------------------------------------------
select tests.login_as(:'b');
select lives_ok(format($$select public.stop_public_share('%s')$$, :'cook'), '別人呼叫沒有作用');
select tests.logout();
select isnt(public.public_cook(:'t1'), null, '別人停不掉作者的');

select tests.login_as(:'a');
select lives_ok(format($$select public.stop_public_share('%s')$$, :'cook'), '停止公開');
select lives_ok(format($$select public.stop_public_share('%s')$$, :'cook'), '再停一次也算成功');
select tests.logout();
select is(public.public_cook(:'t1'), null, '停止後讀不到');
select is(public.public_cook_og(:'t1'), null, '停止後預覽也讀不到');
select tests.login_as(:'b');
select is(public.open_share_link(:'t1'), null, '停止後拿不到紀錄 ID');
select tests.logout();
select ok(format('%s/%s.jpg', :'a', :'og1') in (select public.list_stale_share_previews()), '停止後預覽圖會被清掉');

select tests.login_as(:'a');
select token as t2 from public.enable_public_share(:'cook') \gset
select isnt(:'t2'::text, :'t1'::text, '再次公開換一條新的');
select is((select og_image_id from public.share_links where token = :'t2'), null, '新的一條沒有舊的預覽圖');
select tests.logout();
select is(public.public_cook(:'t1'), null, '舊的不會恢復');
select isnt(public.public_cook(:'t2'), null, '新的讀得到');

-- 改成只有自己（走 App 的函式）
select tests.login_as(:'a');
select lives_ok(format($$select public.update_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"visibility":"private"}')$$, :'cook', :'cook'), '改成只有自己');
select tests.logout();
select isnt((select revoked_at from public.share_links where token = :'t2'), null, '改成只有自己自動停止');
select is(public.public_cook(:'t2'), null, '只有自己的讀不到');
select tests.login_as(:'a');
select lives_ok(format($$select public.update_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"visibility":"friends"}')$$, :'cook', :'cook'), '改回好友看得到');
select tests.logout();
select is(public.public_cook(:'t2'), null, '改回來不會自動重新公開');

-- 刪除與復原
select tests.login_as(:'a');
select token as t3 from public.enable_public_share(:'cook') \gset
select lives_ok(format($$select public.delete_cook('%s')$$, :'cook'), '刪除紀錄');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'cook'), '23514', 'cook_not_shareable', '刪除的不能公開');
select tests.logout();
select isnt((select revoked_at from public.share_links where token = :'t3'), null, '刪除自動停止');
select is(public.public_cook(:'t3'), null, '刪除的讀不到');
select tests.login_as(:'a');
select lives_ok(format($$select public.restore_cook('%s')$$, :'cook'), '復原');
select tests.logout();
select is(public.public_cook(:'t3'), null, '復原不會自動重新公開');

-- 讀的時候會重新檢查，不只靠觸發器
select tests.login_as(:'a');
select token as t4 from public.enable_public_share(:'cook') \gset
select tests.logout();
alter table public.cooks disable trigger cooks_revoke_share_link;
update public.cooks set visibility = 'private' where id = :'cook';
select is(public.public_cook(:'t4'), null, '連結還在，紀錄看不到就不給');
update public.cooks set visibility = 'friends', deleted_at = now() where id = :'cook';
select is(public.public_cook_og(:'t4'), null, '刪除的也不給');
update public.cooks set deleted_at = null where id = :'cook';
alter table public.cooks enable trigger cooks_revoke_share_link;
select isnt(public.public_cook(:'t4'), null, '（對照）恢復後讀得到');

-- 帳號停用
update public.user_profiles set status = 'suspended' where user_id = :'a';
select is(public.public_cook(:'t4'), null, '作者停用時讀不到');
select is(public.public_cook_og(:'t4'), null, '作者停用時預覽也讀不到');
select tests.login_as(:'a');
select throws_ok(format($$select public.enable_public_share('%s')$$, :'older'), '42501', null, '停用的人不能公開');
select throws_ok(format($$select public.stop_public_share('%s')$$, :'cook'), '42501', null, '停用的人不能呼叫停止');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('share-previews', '%s/%s.jpg')$$, :'a', :'p1'), '42501', null, '停用的人不能上傳預覽圖');
select tests.logout();

-- 帳號刪除：連結跟著刪掉
delete from auth.users where id = :'a';
select is((select count(*)::int from public.share_links), 0, '帳號刪除，連結一起刪');

select * from finish();
rollback;
