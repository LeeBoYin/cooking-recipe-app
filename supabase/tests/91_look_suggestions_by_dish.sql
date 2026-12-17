-- 2-59 請朋友來看：面板最上面列出也想做這道菜的朋友（02 K、16 look_invite_suggestions）
-- a 是作者；b、c、d、g 是好友（g 已經做過這道）；e 不是好友；f 是好友但被 a 封鎖
begin;
select plan(17);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset
select tests.create_user('g@zhusha.test') as g \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'a'::uuid, u), greatest(:'a'::uuid, u), 'accepted', :'a', 'invite', now()
  from unnest(array[:'b', :'c', :'d', :'f', :'g']::uuid[]) u;
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'f');

create temp table dd as select row_number() over (order by id) as n, id, name from (select id, name from public.dishes order by id limit 3) x;
select id as d1, name as n1 from dd where n = 1 \gset
select private.uuid_v7() as ua \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url)
  values (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok', null);

-- a 的草稿：菜名是字典裡的一道菜（版本還沒有 dish_id，發佈時才算），和一個沒有字典的草稿
select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status) values (:'ca', :'a', :'va', :'n1', current_date, 'friends', 'draft');
select private.uuid_v7() as vo \gset
select private.uuid_v7() as co \gset
insert into public.versions (id, user_id, venue_user_id) values (:'vo', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status) values (:'co', :'a', :'vo', 'zzz沒有這道菜', current_date, 'friends', 'draft');
-- b 的草稿（a 不能拿來查）
select private.uuid_v7() as vb \gset
select private.uuid_v7() as cb \gset
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status) values (:'cb', :'b', :'vb', :'n1', current_date, 'friends', 'draft');

create function pg_temp.sug(p_user uuid, p_cook uuid, p_wish uuid default null) returns text language plpgsql as $$
declare v text;
begin
  perform tests.login_as(p_user);
  select coalesce(string_agg(s.friend_id::text || ':' || s.reason, ',' order by s.friend_id::text, s.reason), '') into v
    from public.look_invite_suggestions(p_wish, p_cook) s;
  perform tests.logout();
  return v;
end;
$$;

-- 預期的結果：token 排序後用逗號接起來
create function pg_temp.exp(p_tokens text[]) returns text language sql as
$$ select coalesce(string_agg(x, ',' order by x), '') from unnest(p_tokens) x $$;

-- b：同一道菜、分享的想做；c：同一個網址（沒有一道菜）；d：同一道菜但沒分享
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (private.uuid_v7(), :'b', :'n1', :'d1', true);
insert into public.wishes (id, user_id, title, ancestor_id, shared_to_feed) values (private.uuid_v7(), :'c', 'c 的想做', :'ua', true);
select private.uuid_v7() as wd \gset
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (:'wd', :'d', :'n1', :'d1', false);
-- e 不是好友、f 被封鎖：同一道菜、分享
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (private.uuid_v7(), :'e', :'n1', :'d1', true);
insert into public.wishes (id, user_id, title, dish_id, shared_to_feed) values (private.uuid_v7(), :'f', :'n1', :'d1', true);

select is(pg_temp.sug(:'a', :'ca'), :'b' || ':also', '同一道菜、分享的想做：不用掛想做也列');
select is(pg_temp.sug(:'a', :'co'), '', '菜名對不到字典、沒有網址就沒有');

-- c 的網址：草稿參考了同一個網址
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'co', 'ancestor', :'ua');
select is(pg_temp.sug(:'a', :'co'), :'c' || ':also', '同一個網址也列');
delete from public.cook_sources where cook_id = :'co';

-- 沒分享的、不是好友的、被封鎖的都不列（前面的結果裡只有 b）
update public.wishes set shared_to_feed = true where id = :'wd';
select is(pg_temp.sug(:'a', :'ca'), pg_temp.exp(array[:'b' || ':also', :'d' || ':also']), '分享了之後才列');
update public.wishes set shared_to_feed = false where id = :'wd';

-- 做過了、刪掉了的不列
update public.wishes set done_at = now() where user_id = :'b';
select is(pg_temp.sug(:'a', :'ca'), '', '標成做過了的不列');
update public.wishes set done_at = null where user_id = :'b';
update public.wishes set deleted_at = now() where user_id = :'b';
select is(pg_temp.sug(:'a', :'ca'), '', '刪掉的不列');
update public.wishes set deleted_at = null where user_id = :'b';

-- 寫出的紀錄還在就算做過了
select private.uuid_v7() as vb2 \gset
select private.uuid_v7() as cb2 \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id) values (:'vb2', :'b', :'d1', 'dictionary', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
  values (:'cb2', :'b', :'vb2', :'n1', current_date, 'friends', 'published', now());
select is(pg_temp.sug(:'a', :'ca'), '', 'b 已經發佈過這道，不列');
update public.cooks set visibility = 'private' where id = :'cb2';
select is(pg_temp.sug(:'a', :'ca'), :'b' || ':also', 'b 的紀錄 a 看不到，照樣列');
update public.cooks set deleted_at = now() where id = :'cb2';
select is(pg_temp.sug(:'a', :'ca'), :'b' || ':also', 'b 的紀錄刪掉了，列');

-- g：想做同一道菜，也做過同一個網址的紀錄（看得到）
insert into public.wishes (id, user_id, title, ancestor_id, shared_to_feed) values (private.uuid_v7(), :'g', 'g 的想做', :'ua', true);
select private.uuid_v7() as vg \gset
select private.uuid_v7() as cg \gset
insert into public.versions (id, user_id, venue_user_id) values (:'vg', :'g', :'g');
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
  values (:'cg', :'g', :'vg', 'g 做了', current_date, 'friends', 'published', now());
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'cg', 'ancestor', :'ua');
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'co', 'ancestor', :'ua');
select is(pg_temp.sug(:'a', :'co'), :'c' || ':also', 'g 做過同一個網址，不列；c 還是列');

-- 草稿自己沒附網址，但同一個版本發佈過的紀錄參考過：跟著版本的來源
delete from public.cook_sources where cook_id = :'co';
select is(pg_temp.sug(:'a', :'co'), '', '拿掉網址就沒有');
select private.uuid_v7() as co0 \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
  values (:'co0', :'a', :'vo', '第一次做', current_date, 'friends', 'published', now());
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'co0', 'ancestor', :'ua');
select is(pg_temp.sug(:'a', :'co'), :'c' || ':also', '版本以前參考過的網址也算');

-- 別人的草稿、不存在的草稿
select is(pg_temp.sug(:'a', :'cb'), '', '別人的草稿什麼都不回');
select is(pg_temp.sug(:'a', private.uuid_v7()), '', '不存在的草稿什麼都不回');

-- 舊版 App 只傳 p_wish_id：source 與同一則想做的朋友照舊
select private.uuid_v7() as wb \gset
select private.uuid_v7() as wa \gset
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'wb', :'b', '滷肉', true);
insert into public.wishes (id, user_id, title, source_wish_id) values (:'wa', :'a', '滷肉', :'wb');
select is(pg_temp.sug(:'a', null, :'wa'), :'b' || ':source', '只傳想做：推薦的朋友');
select is(pg_temp.sug(:'b', null, :'wa'), '', '不是自己的想做什麼都不回');
-- 草稿掛著想做：source 優先，同一個人只回一次
update public.cooks set wish_id = :'wa' where id = :'ca';
select is(pg_temp.sug(:'a', :'ca'), :'b' || ':source', '草稿掛的想做的 source 優先，b 不重複');

select * from finish();
rollback;
