-- 一次性重抓：列出要重抓的祖先、一頁一頁往後拿，只給 service_role
begin;
select plan(6);

select tests.create_user('someone@zhusha.test') as someone \gset

insert into public.ancestors (key, url, kind, domain, fetch_status, thumbnail_url) values
  ('t:fb', 'https://www.facebook.com/reel/1?fs=e', 'post', 'facebook.com', 'failed', null),
  ('t:fbm', 'https://m.facebook.com/a/videos/2', 'post', 'm.facebook.com', 'failed', null),
  ('t:ig', 'https://www.instagram.com/reel/Abc/', 'post', 'instagram.com', 'failed', null),
  ('t:tt', 'https://www.tiktok.com/@a/video/3', 'video', 'tiktok.com', 'ok', 'https://p16.tiktokcdn.com/a.jpeg?x-expires=1&x-signature=b'),
  ('t:tt-copied', 'https://www.tiktok.com/@a/video/4', 'video', 'tiktok.com', 'ok', 'https://x.supabase.co/storage/v1/object/public/link-thumbnails/a.jpg?v=1&expires=1'),
  ('t:yt', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'video', 'youtube.com', 'ok', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'),
  ('t:notfb', 'https://notfacebook.com/a', 'link', 'notfacebook.com', 'failed', null);

select is(
  (select array_agg(key order by key) from public.list_ancestors_to_refresh(null, 100) where key like 't:%'),
  array['t:fb', 't:fbm', 't:ig', 't:tt'],
  'Facebook、Instagram，以及縮圖會過期、還沒存副本的'
);

-- 一頁兩筆，往後拿到底
create temp table pages (page integer, id uuid, key text);
do $$
declare
  v_after uuid;
  v_page integer := 0;
  v_n integer;
begin
  loop
    insert into pages select v_page, l.id, l.key from public.list_ancestors_to_refresh(v_after, 2) l;
    get diagnostics v_n = row_count;
    exit when v_n = 0;
    select max(p.id::text)::uuid into v_after from pages p where p.page = v_page;
    v_page := v_page + 1;
  end loop;
end $$;
select is((select max(c)::int from (select count(*) c from pages group by page) x), 2, '一頁最多 p_limit 筆');
select is((select count(*)::int from pages where key like 't:%'), 4, '用上一頁最後的 id 往後拿，不重複也不漏');

select tests.login_as(:'someone');
select throws_ok($$select * from public.list_ancestors_to_refresh(null, 10)$$, '42501', null, '登入的人不能呼叫');
select tests.logout();

set local role anon;
select throws_ok($$select * from public.list_ancestors_to_refresh(null, 10)$$, '42501', null, '匿名不能呼叫');
reset role;

set local role service_role;
select lives_ok($$select * from public.list_ancestors_to_refresh(null, 10)$$, 'service_role 可以呼叫');
reset role;

select * from finish();
rollback;
