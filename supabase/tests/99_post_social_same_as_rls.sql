-- 2-82 post_social 改成 SECURITY DEFINER、每則動態只判斷一次權限：
-- 同一批資料，對每個看的人，結果要和照 RLS 讀（原本的 SECURITY INVOKER 寫法）一模一樣。
-- 以後改了反應、留言、留言愛心、暱稱的可見規則而 post_social 沒跟上，這裡會失敗。
-- A 起頭；好友 A–B、A–C、A–E、A–F、B–C；D 誰都不認識；E 之後封鎖 C；F 留言後刪帳號。
begin;
select plan(10);

-- 原本照 RLS 讀的寫法（20261209000119_comment_hearts.sql 的 post_social），只在這個交易裡
create function public.post_social_rls_reference(p_post_ids uuid[])
returns table (post_id uuid, reactions jsonb, comment_count integer, latest_comment jsonb, reactor_count integer, preview_comments jsonb)
language sql stable security invoker set search_path = ''
as $$
  select
    pid,
    coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine) order by x.n desc, x.first_at)
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select auth.uid())) as mine, min(r.created_at) as first_at
        from public.reactions r where r.post_id = pid group by r.kind
      ) x
    ), '[]'::jsonb),
    (select count(*)::int from public.comments c where c.post_id = pid),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c where c.post_id = pid order by c.created_at desc, c.id desc limit 1
    ),
    (select count(distinct r.user_id)::int from public.reactions r where r.post_id = pid),
    coalesce((
      with cs as (
        select c.id, c.user_id, c.text, c.created_at,
          (select count(*)::int from public.comment_reactions cr where cr.comment_id = c.id) as hearts,
          row_number() over (order by c.created_at desc, c.id desc) as recency
        from public.comments c where c.post_id = pid
      ),
      top as (
        select cs.id from cs where cs.recency > 1 and cs.hearts >= 2
        order by cs.hearts desc, cs.created_at desc, cs.id desc limit 1
      ),
      picked as (
        select cs.* from cs
        where cs.recency = 1 or cs.id = (select top.id from top) or (cs.recency = 2 and not exists (select 1 from top))
      )
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'text', p.text, 'created_at', p.created_at, 'hearts', p.hearts,
          'level', case
            when p.user_id is null then 'gone'
            when p.user_id = (select auth.uid()) then 'self'
            when i.display_name is not null then 'named'
            else 'anonymous'
          end,
          'display_name', i.display_name
        )
        order by p.created_at, p.id
      )
      from picked p left join public.user_identities i on i.user_id = p.user_id
    ), '[]'::jsonb)
  from unnest(p_post_ids[1:50]) as pid;
$$;
grant execute on function public.post_social_rls_reference(uuid[]) to authenticated;

create function tests.social_diff(p_ids uuid[])
returns jsonb language sql as $$
  select jsonb_build_object(
    'new', (select jsonb_agg(to_jsonb(s) order by s.post_id) from public.post_social(p_ids) s),
    'rls', (select jsonb_agg(to_jsonb(s) order by s.post_id) from public.post_social_rls_reference(p_ids) s)
  );
$$;
grant execute on function tests.social_diff(uuid[]) to authenticated;

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'a'::uuid, :'b'::uuid), (:'a', :'c'), (:'a', :'e'), (:'a', :'f'), (:'b', :'c')) v(x, y);

-- 暱稱：B、C 有設，其他人沒有
update public.user_identities set display_name = '小B' where user_id = :'b';
update public.user_identities set display_name = '小C' where user_id = :'c';

select private.uuid_v7() as va \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as cp \gset
select private.uuid_v7() as cc \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as m1 \gset
select private.uuid_v7() as m2 \gset
select private.uuid_v7() as m3 \gset
select private.uuid_v7() as m4 \gset
select private.uuid_v7() as m5 \gset
select private.uuid_v7() as m6 \gset
select private.uuid_v7() as n1 \gset
select private.uuid_v7() as n2 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a'), (:'vc', :'c', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'cp', :'a', :'va', 'A自己看的', '2026-11-21', 'published', 'private', now() - interval '2 days'),
  (:'cc', :'c', :'vc', 'C的滷蛋', '2026-11-22', 'published', 'friends', now() - interval '1 day');
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w1', :'a', '薑母鴨', true);

-- A 的紀錄：B、C、E、F、A 都按反應、都留言；C 的紀錄：A、B 按、留言
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select public.toggle_reaction(:'ca', 'fire');
select public.add_comment(:'m1', :'ca', 'B 第一則');
select public.toggle_reaction(:'cc', 'yummy');
select public.add_comment(:'n1', :'cc', 'B 留給 C');
select public.toggle_reaction(:'w1', 'yummy');
select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'yummy');
select public.add_comment(:'m2', :'ca', 'C 問醬油');
select tests.login_as(:'e');
select public.toggle_reaction(:'ca', 'fire');
select public.add_comment(:'m3', :'ca', 'E 說好香');
select tests.login_as(:'f');
select public.toggle_reaction(:'ca', 'yummy');
select public.add_comment(:'m4', :'ca', 'F 之後刪帳號');
select tests.login_as(:'a');
select public.toggle_reaction(:'ca', 'yummy');
select public.add_comment(:'m5', :'ca', 'A 回答');
select public.add_comment(:'m6', :'ca', 'A 刪掉的');
select public.delete_comment(:'m6');
select public.toggle_reaction(:'cc', 'fire');
select public.add_comment(:'n2', :'cc', 'A 留給 C');
select public.add_comment(private.uuid_v7(), :'w1', 'A 自己的想做');
select public.toggle_reaction(:'cp', 'yummy');
select tests.logout();

-- 時節卡：沒有作者、人人看得到；只有自己和好友的留言與反應。B、D 各開一串，底下有不是好友的人的回覆
select private.uuid_v7() as sc \gset
select private.uuid_v7() as s1 \gset
select private.uuid_v7() as s2 \gset
select private.uuid_v7() as s3 \gset
select private.uuid_v7() as s4 \gset
insert into public.seasonal_cards (id, year, month, status, source, title, body, published_at)
  values (:'sc', 2099, 1, 'published', 'ai', '一月', '小寒、大寒。', now() - interval '4 days');
insert into public.posts (id, kind, visibility, published_at) values (:'sc', 'seasonal', 'friends', now() - interval '4 days');
select tests.login_as(:'b');
select public.add_comment(:'s1', :'sc', 'B 開一串');
select public.toggle_reaction(:'sc', 'want_to_learn');
select tests.login_as(:'d');
select public.toggle_reaction(:'sc', 'want_to_learn');
select public.add_comment(:'s2', :'sc', 'D 開一串');
select tests.login_as(:'f');
select public.toggle_reaction(:'sc', 'fire');
select tests.logout();
-- 不是好友不能回覆；直接放進去，等於回覆之後才解除好友
alter table public.comments disable trigger comments_before_write;
insert into public.comments (id, post_id, user_id, parent_comment_id, text) values
  (:'s3', :'sc', :'d', :'s1', 'D 回覆 B'), (:'s4', :'sc', :'c', :'s2', 'C 回覆 D');
alter table public.comments enable trigger comments_before_write;

-- 留言時間分開，排序才穩定
alter table public.comments disable trigger set_timestamps;
update public.comments set created_at = now() - interval '60 minutes' where id = :'m1';
update public.comments set created_at = now() - interval '50 minutes' where id in (:'m2', :'n1');
update public.comments set created_at = now() - interval '40 minutes' where id in (:'m3', :'n2');
update public.comments set created_at = now() - interval '30 minutes' where id = :'m4';
update public.comments set created_at = now() - interval '20 minutes' where id = :'m5';
update public.comments set created_at = now() - interval '10 minutes' where id = :'m6';
update public.comments set created_at = now() - interval '9 minutes' where id = :'s1';
update public.comments set created_at = now() - interval '8 minutes' where id = :'s2';
update public.comments set created_at = now() - interval '7 minutes' where id = :'s3';
update public.comments set created_at = now() - interval '6 minutes' where id = :'s4';
alter table public.comments enable trigger set_timestamps;

-- 留言愛心：C 的那則有 B、E、C 按（E 之後封鎖 C），B 的那則有 A、C 按
select tests.login_as(:'b');
select public.toggle_comment_reaction(:'m2');
select tests.login_as(:'e');
select public.toggle_comment_reaction(:'m2');
select tests.login_as(:'c');
select public.toggle_comment_reaction(:'m2');
select public.toggle_comment_reaction(:'m1');
select tests.login_as(:'a');
select public.toggle_comment_reaction(:'m1');
select tests.logout();

-- E 封鎖 C；F 刪帳號（留言留下、user_id 變空）
select tests.login_as(:'e');
select public.block_user(:'c');
select tests.logout();
delete from auth.users where id = :'f';

select array[:'ca', :'cp', :'cc', :'w1', :'sc', private.uuid_v7()]::uuid[] as ids \gset

select tests.login_as(:'a');
select is((tests.social_diff(:'ids'))->'new', (tests.social_diff(:'ids'))->'rls', 'A（作者）看到的和照 RLS 讀的一樣');
select tests.login_as(:'b');
select is((tests.social_diff(:'ids'))->'new', (tests.social_diff(:'ids'))->'rls', 'B（A、C 的好友）一樣');
select tests.login_as(:'c');
select is((tests.social_diff(:'ids'))->'new', (tests.social_diff(:'ids'))->'rls', 'C（被 E 封鎖）一樣');
select tests.login_as(:'d');
select is((tests.social_diff(:'ids'))->'new', (tests.social_diff(:'ids'))->'rls', 'D（陌生人）一樣');
select tests.login_as(:'e');
select is((tests.social_diff(:'ids'))->'new', (tests.social_diff(:'ids'))->'rls', 'E（封鎖了 C）一樣');
select tests.logout();

-- 確認這批資料真的碰到幾種情況，比對才有意義
select tests.login_as(:'e');
select is(
  (select s.comment_count from public.post_social(array[:'ca']::uuid[]) s),
  4, 'E 看 A 的紀錄：C 的留言和刪掉的不算（剩 B、E、F、A 的）'
);
select tests.login_as(:'d');
select is(
  (select s.reactions from public.post_social(array[:'ca']::uuid[]) s),
  '[]'::jsonb, '看不到的動態照舊回空的'
);
select tests.login_as(:'b');
select is(
  (select count(*)::int from public.post_social(array[:'ca', :'cp', :'cc', :'w1']::uuid[])),
  4, '每則動態一列，看不到的也回'
);
select is(
  (select array[s.comment_count, s.reactor_count] from public.post_social(array[:'sc']::uuid[]) s),
  array[2, 1], 'B 看時節卡：自己那一串（含 D 的回覆）與自己的反應；D 開的那一串和底下 C 的回覆都不算'
);
select tests.login_as(:'d');
select is(
  (select array[s.comment_count, s.reactor_count] from public.post_social(array[:'sc']::uuid[]) s),
  array[2, 1], 'D 看時節卡：自己那一串（含 C 的回覆）與自己的反應；自己回覆 B 的跟著 B 那則，看不到'
);
select tests.logout();

select * from finish();
rollback;
