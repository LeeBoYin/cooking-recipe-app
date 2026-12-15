-- feed_recap_peek、mark_feed_recap_seen（2-75）：近況卡片先讀、畫出來才記「看到這裡」。
-- 規則和 88（原本的 feed_recap）一致，差別只在：peek 不動看到哪裡，mark 才記，而且結果要和舊函式一樣。
begin;
select plan(37);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset
select tests.create_user('eve@zhusha.test') as eve \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'alice'::uuid, f::uuid), greatest(:'alice'::uuid, f::uuid), 'accepted', :'alice', 'invite', now()
from unnest(array[:'bob', :'carol', :'dave']) f;

-- 造一筆已發佈的紀錄（p_ago＝多久以前發佈），附兩張照片
create function pg_temp.publish(p_user uuid, p_title text, p_ago interval, p_visibility text default 'friends', p_venue uuid default null)
returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
  v_photo uuid;
  v_path text;
  n int;
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, coalesce(p_venue, p_user));
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, p_title, current_date, p_visibility, 'published', now() - p_ago);
  for n in 1..2 loop
    v_photo := private.uuid_v7();
    v_path := 'users/' || p_user || '/' || v_photo;
    -- 照片的資料列要先有 Storage 的檔案列
    insert into storage.objects (bucket_id, name, owner_id)
      select 'photos', v_path || s || '.webp', p_user::text from unnest(array['', '_feed', '_thumb']) s;
    insert into public.photos (id, owner_type, owner_id, user_id, storage_path, feed_path, thumb_path, width, height, sort_order)
      values (v_photo, 'cook', v_cook, p_user, v_path || '.webp', v_path || '_feed.webp', v_path || '_thumb.webp', 800, 600, n);
  end loop;
  return v_cook;
end;
$$;
create function pg_temp.seen(p_user uuid, p_ago interval) returns void language sql as
  $$ update public.user_settings set feed_recap_seen_at = now() - p_ago where user_id = p_user $$;
create function pg_temp.seen_at(p_user uuid) returns timestamptz language sql as
  $$ select feed_recap_seen_at from public.user_settings where user_id = p_user $$;
-- 以呼叫的人為準；換人呼叫後回到超級使用者好改資料
create function pg_temp.peek_as(p_user uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_user);
  v := public.feed_recap_peek();
  perform tests.logout();
  return v;
end;
$$;
create function pg_temp.mark_as(p_user uuid) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform public.mark_feed_recap_seen();
  perform tests.logout();
end;
$$;
create function pg_temp.old_as(p_user uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_user);
  v := public.feed_recap();
  perform tests.logout();
  return v;
end;
$$;
-- 把看到哪裡倒回一天前再讀
create function pg_temp.peek(p_user uuid) returns jsonb language plpgsql as $$
begin
  perform pg_temp.seen(p_user, interval '1 day');
  return pg_temp.peek_as(p_user);
end;
$$;
create function pg_temp.titles(p jsonb) returns text language sql as
  $$ select string_agg(c->>'title', ',' order by o) from jsonb_array_elements(p->'cooks') with ordinality x(c, o) $$;

select pg_temp.publish(:'bob', 'b1', interval '6 hours') as b1 \gset
select pg_temp.publish(:'bob', 'b2', interval '5 hours') as b2 \gset
select pg_temp.publish(:'carol', 'c1', interval '4 hours') as c1 \gset
select pg_temp.publish(:'carol', 'c2', interval '3 hours') as c2 \gset
select pg_temp.publish(:'bob', 'b3', interval '2 hours') as b3 \gset

select ok((select provolatile = 's' from pg_proc where oid = 'public.feed_recap_peek()'::regprocedure), 'peek 是只讀的（stable）');

-- 新使用者：還沒記過，peek 不出現、也不記；畫出來之後 mark 才記下第一次
select is(pg_temp.seen_at(:'alice'), null, '一開始是空的');
select is(pg_temp.peek_as(:'alice'), null, '沒記過不出現');
select is(pg_temp.seen_at(:'alice'), null, 'peek 不記下看到這裡');
select pg_temp.mark_as(:'alice');
select is(pg_temp.seen_at(:'alice'), now(), 'mark 才記下第一次');

-- 門檻
select is(pg_temp.peek(:'alice'), null, '只有 5 則不出現');
select is(pg_temp.seen_at(:'alice'), now() - interval '1 day', '沒出現也不動看到這裡');
select pg_temp.publish(:'dave', 'd1', interval '1 hour') as d1 \gset
select pg_temp.seen(:'alice', interval '1 day');
select pg_temp.peek_as(:'alice') as r \gset
select is(pg_temp.titles(:'r'), 'd1,b3,c2,c1,b2,b1', '6 則就出現，新的在前');
select is((select jsonb_agg(a->>'name') from jsonb_array_elements((:'r')::jsonb->'authors') a), '["dave", "bob", "carol"]'::jsonb, '作者依最新的紀錄排，不重複');
select is((:'r')::jsonb->'cooks'->0->>'author_id', :'dave', '帶作者的編號');
select is((:'r')::jsonb->'cooks'->0->>'author_name', 'dave', '帶作者的名字');
select is(
  (:'r')::jsonb->'cooks'->0->'photos'->0->>'thumb_path',
  (select thumb_path from public.photos where owner_id = :'d1' and sort_order = 1),
  '照片依順序，第一張是代表照');

-- 沒 mark 就一直在；mark 之後才不再出現
select is(pg_temp.peek_as(:'alice'), (:'r')::jsonb, '讀了不算看過，再讀還是同一張');
select is(pg_temp.seen_at(:'alice'), now() - interval '1 day', '看到哪裡沒動');
select is(pg_temp.old_as(:'alice'), (:'r')::jsonb, '和舊的 feed_recap 回一樣的內容');
select pg_temp.seen(:'alice', interval '1 day');
select pg_temp.mark_as(:'alice');
select is(pg_temp.peek_as(:'alice'), null, 'mark 之後不再出現');
select is(pg_temp.seen_at(:'bob'), null, '不動別人的');

-- 超過 6 則只放 6 張
select pg_temp.publish(:'carol', 'c3', interval '30 minutes') as c3 \gset
select is(pg_temp.titles(pg_temp.peek(:'alice')), 'c3,d1,b3,c2,c1,b2', '最多 6 張');
-- 看到哪裡以前的不算
select pg_temp.seen(:'alice', interval '5 hours 30 minutes');
select is(pg_temp.titles(pg_temp.peek_as(:'alice')), 'c3,d1,b3,c2,c1,b2', '只算之後發佈的，剛好 6 則');
select pg_temp.seen(:'alice', interval '4 hours 30 minutes');
select is(pg_temp.peek_as(:'alice'), null, '之後發佈的只剩 5 則');

-- 不算的東西（下面每一段都讓 7 則裡少 2 則，或加上不該算的）
select pg_temp.publish(:'alice', 'own', interval '10 minutes') as own \gset
select pg_temp.publish(:'eve', 'stranger', interval '10 minutes') as stranger \gset
select pg_temp.publish(:'eve', 'venue', interval '10 minutes', 'friends', :'bob') as venue \gset
select pg_temp.publish(:'bob', 'secret', interval '10 minutes', 'private') as secret \gset
select is(pg_temp.titles(pg_temp.peek(:'alice')), 'c3,d1,b3,c2,c1,b2', '自己的、陌生人的、朋友場地上非好友的、只有自己看的都不算');
select is(pg_temp.old_as(:'alice') is not null, true, '舊的 feed_recap 算出來也有卡片');

update public.cooks set deleted_at = now() where id in (:'b1', :'b2');
select is(pg_temp.titles(pg_temp.peek(:'alice')), null, '刪掉的不算（剩 5 則）');
update public.cooks set deleted_at = null where id in (:'b1', :'b2');

update public.cooks set deleted_at = now(), purged_at = now(), title = '' where id in (:'b1', :'b2');
select is(pg_temp.titles(pg_temp.peek(:'alice')), null, '已清除的不算（剩 5 則）');
update public.cooks set deleted_at = null, purged_at = null, title = case id when :'b1' then 'b1' else 'b2' end where id in (:'b1', :'b2');

insert into public.friend_preferences (user_id, friend_id, mute_feed) values (:'alice', :'carol', true);
select is(pg_temp.peek(:'alice'), null, '不看動態的朋友不算');
delete from public.friend_preferences where user_id = :'alice';

select tests.login_as(:'carol');
select public.block_user(:'alice') is not null;
select tests.logout();
select is(pg_temp.peek(:'alice'), null, '封鎖我的人不算');

-- 想做與歡迎卡片不算
select pg_temp.publish(:'bob', 'b4', interval '20 minutes') as b4 \gset
select is(pg_temp.peek(:'alice'), null, '現在 5 則紀錄');
insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
  values (private.uuid_v7(), 'member_joined', :'bob', :'alice', 'friends', now() - interval '5 minutes');
insert into public.wishes (id, user_id, title, shared_to_feed)
  values (private.uuid_v7(), :'dave', '想做的菜', true);
select is(pg_temp.peek(:'alice'), null, '想做與歡迎卡片不算');

-- user_settings 沒有列：peek 不出錯；mark 補一列並記下
delete from public.user_settings where user_id = :'dave';
select is(pg_temp.peek_as(:'dave'), null, '沒有設定列不出現');
select is(pg_temp.seen_at(:'dave'), null, 'peek 沒有補列');
select pg_temp.mark_as(:'dave');
select is(pg_temp.seen_at(:'dave'), now(), 'mark 補上一列並記下看到這裡');

-- 權限
select tests.login_as(:'alice');
select throws_ok('update public.user_settings set feed_recap_seen_at = null', '42501', null, '不能直接改看到哪裡');
select tests.logout();
set local role anon;
select throws_ok('select public.feed_recap_peek()', '42501', null, '沒登入不能 peek');
select throws_ok('select public.mark_feed_recap_seen()', '42501', null, '沒登入不能 mark');
reset role;
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok('select public.feed_recap_peek()', '42501', null, '停用的帳號不能 peek');
select throws_ok('select public.mark_feed_recap_seen()', '42501', null, '停用的帳號不能 mark');
select throws_ok('select private.feed_recap_data(auth.uid(), now())', '42501', null, '內部函式不開放給 App');
select tests.logout();

select * from finish();
rollback;
