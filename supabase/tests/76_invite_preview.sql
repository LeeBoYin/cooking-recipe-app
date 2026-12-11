-- 邀請頁（Landing Page）的邀請者精簡預覽：invite_preview 權限與隱私邊界
begin;
select plan(17);

select tests.create_user('inviter@zhusha.test') as inviter \gset
select tests.create_user('other@zhusha.test') as other \gset
update public.user_identities set display_name = '阿美' where user_id = :'inviter';
update public.user_profiles set role = 'system_admin' where user_id = :'inviter';

-- 邀請者大頭貼
select private.uuid_v7() as av_id \gset
insert into storage.objects (bucket_id, name)
values ('photos', 'users/' || :'inviter' || '/avatar/' || :'av_id' || '.webp');
insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height, sort_order)
values (:'av_id', :'inviter', 'avatar', :'inviter',
        'users/' || :'inviter' || '/avatar/' || :'av_id' || '.webp',
        'users/' || :'inviter' || '/avatar/' || :'av_id' || '.webp',
        'users/' || :'inviter' || '/avatar/' || :'av_id' || '.webp',
        400, 400, 0);

-- 造一筆紀錄並視需要加代表照
create function pg_temp.make_cook(
  p_user uuid, p_title text, p_subtitle text, p_on date,
  p_visibility text default 'friends', p_status text default 'published',
  p_deleted boolean default false, p_with_photo boolean default true
) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
  v_p1 uuid := private.uuid_v7();
  v_p2 uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, subtitle, cooked_on, status, visibility, published_at, deleted_at)
  values (v_cook, p_user, v_ver, p_title, p_subtitle, p_on, p_status, p_visibility,
          case when p_status = 'published' then now() end, case when p_deleted then now() end);
  if p_with_photo then
    insert into storage.objects (bucket_id, name)
    values
      ('photos', 'users/' || p_user || '/' || v_p1 || '.webp'),
      ('photos', 'users/' || p_user || '/' || v_p1 || '_feed.webp'),
      ('photos', 'users/' || p_user || '/' || v_p1 || '_thumb.webp'),
      ('photos', 'users/' || p_user || '/' || v_p2 || '.webp'),
      ('photos', 'users/' || p_user || '/' || v_p2 || '_feed.webp'),
      ('photos', 'users/' || p_user || '/' || v_p2 || '_thumb.webp');
    -- 故意先插 sort_order = 1 再插 0，確認取的是第一張代表照
    insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height, sort_order)
    values
      (v_p2, p_user, 'cook', v_cook, 'users/' || p_user || '/' || v_p2 || '.webp',
       'users/' || p_user || '/' || v_p2 || '_feed.webp', 'users/' || p_user || '/' || v_p2 || '_thumb.webp', 800, 800, 1),
      (v_p1, p_user, 'cook', v_cook, 'users/' || p_user || '/' || v_p1 || '.webp',
       'users/' || p_user || '/' || v_p1 || '_feed.webp', 'users/' || p_user || '/' || v_p1 || '_thumb.webp', 800, 800, 0);
  end if;
  return v_cook;
end;
$$;

-- 5 筆正常可顯示的紀錄（應只取最新 4 筆）
select pg_temp.make_cook(:'inviter', '最舊的菜', null, '2026-11-01') as c_old \gset
select pg_temp.make_cook(:'inviter', '紅燒肉', '冬至加糖版', '2026-11-10') as c1 \gset
select pg_temp.make_cook(:'inviter', '番茄炒蛋', null, '2026-11-12') as c2 \gset
select pg_temp.make_cook(:'inviter', '麻婆豆腐', '微辣', '2026-11-15') as c3 \gset
select pg_temp.make_cook(:'inviter', '蛤蜊絲瓜', '颱風天', '2026-11-20') as c4 \gset
-- 不應出現的紀錄：私人、草稿、已刪除、沒有照片、別人的菜
select pg_temp.make_cook(:'inviter', '私人試驗菜', null, '2026-12-01', 'private', 'published', false, true);
select pg_temp.make_cook(:'inviter', '草稿菜', null, '2026-12-02', 'friends', 'draft', false, true);
select pg_temp.make_cook(:'inviter', '刪掉的菜', null, '2026-12-03', 'friends', 'published', true, true);
select pg_temp.make_cook(:'inviter', '沒照片的菜', null, '2026-12-04', 'friends', 'published', false, false);
select pg_temp.make_cook(:'other', '別人的菜', null, '2026-12-05');

-- 建兩筆邀請：正常會加好友、不加好友
create temp table inv_ok as select * from public.create_invite(private.uuid_v7(), null, 'free', true, :'inviter');
create temp table inv_nobf as select * from public.create_invite(private.uuid_v7(), null, 'free', false, :'inviter');
grant select on inv_ok, inv_nobf to public;

-- 1. 權限：anon 與 authenticated 都不能直接呼叫
set local role anon;
select throws_ok($$select public.invite_preview((select invite_id from inv_ok))$$, '42501', null, 'anon 不能呼叫 invite_preview');
reset role;

select tests.login_as(:'other');
select throws_ok($$select public.invite_preview((select invite_id from inv_ok))$$, '42501', null, 'authenticated 不能呼叫 invite_preview');
select tests.logout();

-- 2. service_role 呼叫：拿到暱稱、大頭貼與最新 4 筆好友可見紀錄
set local role service_role;
create temp table res as select public.invite_preview((select invite_id from inv_ok)) as j;
create temp table res_nobf as select public.invite_preview((select invite_id from inv_nobf)) as j;
grant select on res, res_nobf to public;
reset role;

select is((select j ->> 'inviter_name' from res), '阿美', '回傳邀請者暱稱');
select is((select j ->> 'inviter_avatar_path' from res), 'users/' || :'inviter' || '/avatar/' || :'av_id' || '.webp', '回傳大頭貼路徑');
select is((select jsonb_array_length(j -> 'cooks') from res), 4, '最多只回 4 筆紀錄');
select is(
  (select array_agg(elem ->> 'title') from res, jsonb_array_elements(j -> 'cooks') elem),
  array['蛤蜊絲瓜', '麻婆豆腐', '番茄炒蛋', '紅燒肉'],
  '依 cooked_on 由新到舊排序，且排除私人、草稿、已刪除、無照片、別人與超過 4 筆的舊菜'
);
select is((select j -> 'cooks' -> 0 ->> 'subtitle' from res), '颱風天', '保留副標題');
select is((select j -> 'cooks' -> 0 ->> 'cooked_on' from res), '2026-11-20', '保留料理日期');
select ok((select (j -> 'cooks' -> 0 ->> 'feed_path') like '%_feed.webp' from res), '包含 feed_path');
select ok((select (j -> 'cooks' -> 0 ->> 'thumb_path') like '%_thumb.webp' from res), '包含 thumb_path');
select is(
  (select array_agg(k order by k) from res, jsonb_object_keys(j -> 'cooks' -> 0) k),
  array['cooked_on', 'feed_path', 'id', 'subtitle', 'thumb_path', 'title'],
  '每筆紀錄只含最小必要欄位，不含內文或其他朋友資訊'
);

-- 3. befriend_inviter = false：不回料理預覽
select is((select j ->> 'inviter_name' from res_nobf), '阿美', '不加好友的邀請仍回邀請者暱稱');
select is((select jsonb_array_length(j -> 'cooks') from res_nobf), 0, 'befriend_inviter 為假時不回料理預覽');

-- 4. 過期、已用掉、已撤銷、停用帳號：全部回空值
update public.invites set expires_at = now() - interval '1 second' where id = (select invite_id from inv_ok);
set local role service_role;
select is(public.invite_preview((select invite_id from inv_ok)), null, '過期的邀請回空值');
reset role;

update public.invites set expires_at = now() + interval '14 days', status = 'accepted', accepted_at = now(), token = null where id = (select invite_id from inv_ok);
set local role service_role;
select is(public.invite_preview((select invite_id from inv_ok)), null, '已接受的邀請回空值');
reset role;

update public.invites set status = 'revoked', accepted_at = null, token = null where id = (select invite_id from inv_ok);
set local role service_role;
select is(public.invite_preview((select invite_id from inv_ok)), null, '已撤銷的邀請回空值');
reset role;

update public.invites set status = 'pending', token = (select token from inv_ok) where id = (select invite_id from inv_ok);
update public.user_profiles set status = 'suspended' where user_id = :'inviter';
set local role service_role;
select is(public.invite_preview((select invite_id from inv_ok)), null, '邀請者停用時回空值');
reset role;

select * from finish();
rollback;
