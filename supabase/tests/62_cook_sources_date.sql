-- 2-21 寫紀錄的參考了、用了與做的日期
-- 做的日期不能是未來；用了新加的只能是自己的紀錄；接著做只能挑看得到的朋友紀錄、只有草稿能改；草稿的 wish_id 只能是自己的想做。
-- A、B 是好友；C 誰都不認識。
begin;
select plan(21);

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

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as cb_pub \gset
select private.uuid_v7() as cb_old \gset
select private.uuid_v7() as cc \gset
select private.uuid_v7() as d1 \gset
select private.uuid_v7() as d2 \gset
select private.uuid_v7() as d3 \gset
select private.uuid_v7() as d4 \gset
select private.uuid_v7() as w_b \gset
select private.uuid_v7() as w_a \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a'), (:'vb', :'b', :'b'), (:'vc', :'c', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'cb_pub', :'b', :'vb', 'B的湯', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'cb_old', :'b', :'vb', 'B的舊菜', '2026-11-10', 'published', 'friends', now() - interval '13 days'),
  (:'cc', :'c', :'vc', 'C的湯', '2026-11-20', 'published', 'friends', now() - interval '3 days');
insert into public.wishes (id, user_id, title) values (:'w_b', :'b', '想做的菜'), (:'w_a', :'a', 'A 想做的菜');

---------------------------------------------------------------------------
-- 做的日期
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select cooked_on from public.save_cook(:'d1', null, '{"title": "今天的菜"}')), (now() at time zone 'Asia/Taipei')::date, '沒帶日期：預設今天');
select is((select cooked_on from public.save_cook(:'d1', (select updated_at from public.cooks where id = :'d1'), '{"cooked_on": "2026-10-01"}')), '2026-10-01'::date, '補發以前做的菜：可以選過去的日期');
select is(tests.error_of(format($$select public.save_cook('%s', '%s', '{"cooked_on": "2099-01-01"}')$$, :'d1', (select updated_at from public.cooks where id = :'d1'))),
  '22023: invalid_argument: cooked_on / future', '不能選未來的日期');
select is((select cooked_on from public.cooks where id = :'d1'), '2026-10-01'::date, '被拒絕後日期沒動');
select is(tests.error_of(format($$select public.save_cook('%s', null, jsonb_build_object('cooked_on', ((now() at time zone 'Asia/Taipei')::date + 3)::text))$$, :'d2')),
  '22023: invalid_argument: cooked_on / future', '新草稿一開始就帶未來的日期也擋');
select lives_ok(format($$select public.save_cook('%s', null, jsonb_build_object('cooked_on', ((now() at time zone 'Asia/Taipei')::date)::text))$$, :'d2'), '今天可以');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{"cooked_on": "2099-01-01"}')$$, :'cb_pub', (select updated_at from public.cooks where id = :'cb_pub'))),
  '22023: invalid_argument: cooked_on / future', '發佈後補寫日期也不能選未來');
select lives_ok(format($$select public.update_cook('%s', '%s', '{"title": "B的湯（改）"}')$$, :'cb_pub', (select updated_at from public.cooks where id = :'cb_pub')), '日期沒動的補寫不受影響');
select tests.logout();

---------------------------------------------------------------------------
-- 用了：新加的只能是自己的紀錄
---------------------------------------------------------------------------
select tests.login_as(:'b');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cb_old'), '用了自己的紀錄');
select is(tests.error_of(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "uses", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cb_old', :'ca')),
  '23514: source_invalid / not_found', '新加朋友看得到的紀錄：不收');
select is((select count(*)::int from public.cook_sources where cook_id = :'d4' and kind = 'uses'), 1, '被拒絕時來源沒動');
select is(tests.error_of(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cc')),
  '23514: source_invalid / not_found', '陌生人的紀錄不收');
select tests.logout();

-- 以前挑過的朋友紀錄：保留，也可以拿掉
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'d4', 'uses', :'ca');
select tests.login_as(:'b');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "uses", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cb_old', :'ca'), '以前挑過的朋友紀錄：整份清單再送一次照收');
select is((select count(*)::int from public.cook_sources where cook_id = :'d4' and kind = 'uses' and source_cook_id = :'ca'), 1, '朋友的來源保留');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cb_old'), '可以拿掉朋友的來源');
select is((select count(*)::int from public.cook_sources where cook_id = :'d4' and kind = 'uses' and source_cook_id = :'ca'), 0, '拿掉了');
select tests.logout();

---------------------------------------------------------------------------
-- 接著做：只能挑看得到的朋友紀錄
---------------------------------------------------------------------------
select tests.login_as(:'b');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'ca'), '草稿接著朋友的紀錄做');
select is(tests.error_of(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'d4', :'d4', :'cc')),
  '23514: source_invalid / not_found', '陌生人的紀錄看不到：資料庫擋下');
select tests.logout();

---------------------------------------------------------------------------
-- 草稿的 wish_id：只能是自己的想做，可以清掉
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select wish_id from public.save_cook(:'d3', null, format('{"wish_id": "%s"}', :'w_b')::jsonb)), :'w_b'::uuid, '挑自己的想做');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"wish_id": "%s"}')$$, :'d3', (select updated_at from public.cooks where id = :'d3'), :'w_a'),
  'P0002', 'wish_not_found', '別人的想做不能挑');
select is((select wish_id from public.save_cook(:'d3', (select updated_at from public.cooks where id = :'d3'), '{"wish_id": null}')), null, '帶 null 是拿掉');
select tests.logout();

select * from finish();
rollback;
