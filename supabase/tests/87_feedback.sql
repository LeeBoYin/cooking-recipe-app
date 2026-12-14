-- 2-46 回報問題與給建議（02 N〈回報問題／給建議〉、K、05 Feedback、16）
-- A、B 是一般使用者（彼此是好友）；G 是系統管理員。
begin;
select plan(60);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('g@zhusha.test') as g \gset
update public.user_profiles set role = 'system_admin' where user_id = :'g';
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as f1 \gset
select private.uuid_v7() as f2 \gset
select private.uuid_v7() as f3 \gset
select private.uuid_v7() as fx \gset

---------------------------------------------------------------------------
-- 截圖的 Storage
---------------------------------------------------------------------------
select tests.login_as(:'a');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/1.webp')$$, :'a', :'f1'),
  '可以上傳到自己的前綴');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/2.webp')$$, :'a', :'f1'), '第二張');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/1.webp')$$, :'b', :'f1'),
  '42501', null, '不能上傳到別人的前綴');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/4.webp')$$, :'a', :'f1'),
  '42501', null, '只有 1～3');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/x/1.webp')$$, :'a'),
  '42501', null, '路徑格式不對一律拒絕');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/1.webp/x')$$, :'a', :'f2'),
  '42501', null, '不能多一層');
select is((select count(*)::int from storage.objects where bucket_id = 'feedback'), 0, '上傳的人自己也讀不到');
update storage.objects set name = name || 'x' where bucket_id = 'feedback';
select tests.logout();
select is((select count(*)::int from storage.objects where bucket_id = 'feedback' and name like '%webp'), 2, '不能改自己的截圖');
select tests.login_as(:'b');
select is((select count(*)::int from storage.objects where bucket_id = 'feedback'), 0, '別人讀不到截圖');
select tests.logout();
select tests.login_as(:'g', 'aal2');
select is((select count(*)::int from storage.objects where bucket_id = 'feedback'), 0, '管理員用自己的登入也讀不到（要經 admin 函式）');
select tests.logout();
set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'feedback'), 0, '匿名讀不到');
reset role;

---------------------------------------------------------------------------
-- 送出
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok(format($$select public.submit_feedback('%s', 'other', 'x', 0, '1.0', 'ios', true)$$, :'f1'), '22023', 'invalid_argument', '類型只有兩種');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', '  ' || chr(10) || ' ', 0, '1.0', 'ios', true)$$, :'f1'), '22023', 'invalid_argument', '文字必填');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', repeat('字', 1001), 0, '1.0', 'ios', true)$$, :'f1'), '22023', 'invalid_argument', '最多 1,000 字');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', 'x', 4, '1.0', 'ios', true)$$, :'f1'), '22023', 'invalid_argument', '最多 3 張');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', 'x', 3, '1.0', 'ios', true)$$, :'f1'), '23514', 'screenshot_missing', '檔案沒傳完不能送');
select lives_ok(format($$select public.submit_feedback('%s', 'bug', '  畫面壞了  ', 2, '1.0.0', 'ios', true)$$, :'f1'), '送出');
select lives_ok(format($$select public.submit_feedback('%s', 'idea', '別的字', 0, '1.0.0', 'ios', true)$$, :'f1'), '同一個 id 重送算成功');
select is((select message from public.my_feedback(:'f1')), '畫面壞了', '讀得到自己的，文字去掉頭尾空白、重送不改內容');
select throws_ok('select * from public.feedback', '42501', null, '不能直接讀表');
select throws_ok(format($$insert into public.feedback (id, user_id, kind, message, app_version, platform, installed) values ('%s', '%s', 'bug', 'x', '1', 'ios', true)$$, :'fx', :'a'), '42501', null, '不能直接寫表');
select tests.logout();

select tests.login_as(:'b');
select throws_ok(format($$select * from public.my_feedback('%s')$$, :'f1'), 'P0002', 'not_found', '看不到別人的回報');
select throws_ok(format($$select * from public.my_feedback('%s')$$, :'fx'), 'P0002', 'not_found', '不存在的一樣回覆');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', 'x', 0, '1.0', 'ios', true)$$, :'f1'), '22023', 'invalid_argument', '不能用別人的 id');
select throws_ok(format($$select public.admin_list_feedback('%s')$$, :'g'), '42501', null, '一般使用者不能呼叫後台函式');
select throws_ok(format($$select public.admin_resolve_feedback('%s', '%s', 'x')$$, :'g', :'f1'), '42501', null, '也不能處理回報');
select throws_ok('select public.list_stale_feedback_screenshots()', '42501', null, '清理的函式只給服務權限');
select throws_ok('select public.mark_feedback_screenshots_deleted()', '42501', null, '同上');
select tests.logout();

-- 24 小時最多 10 則
select tests.login_as(:'b');
select lives_ok($$select public.submit_feedback(private.uuid_v7(), 'idea', 'n', 0, '1', 'android', false) from generate_series(1, 10)$$, '10 則可以');
select throws_ok($$select public.submit_feedback(private.uuid_v7(), 'idea', 'n', 0, '1', 'android', false)$$, 'P0001', 'rate_limited', '第 11 則擋下');
select tests.logout();
update public.feedback set created_at = now() - interval '25 hours' where user_id = :'b';
select tests.login_as(:'b');
select lives_ok(format($$select public.submit_feedback('%s', 'idea', '又可以了', 0, '1', 'desktop', false)$$, :'f3'), '超過 24 小時的不算');
select tests.logout();

-- 停用的帳號
update public.user_profiles set status = 'suspended' where user_id = :'b';
select tests.login_as(:'b');
select throws_ok(format($$select public.submit_feedback('%s', 'bug', 'x', 0, '1', 'ios', true)$$, :'fx'), '42501', null, '停用的帳號不能送');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('feedback', 'users/%s/%s/1.webp')$$, :'b', :'fx'), '42501', null, '也不能上傳');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'b';

---------------------------------------------------------------------------
-- 後台
---------------------------------------------------------------------------
select throws_ok(format($$select public.admin_list_feedback('%s')$$, :'a'), '42501', 'forbidden', '不是管理員的 id 不行');
select is((select count(*)::int from public.admin_list_feedback(:'g', 'new', null, null, 100)), 12, '新的全部列出');
select is((select count(*)::int from public.admin_list_feedback(:'g', 'new', null, null, 5)), 5, '分頁');
select is((select (public.admin_get_overview(:'g') ->> 'new_feedback')::int), 12, '總覽的新回饋則數');
select results_eq(
  format($$select display_name, message, screenshot_count from public.admin_list_feedback('%s', 'new', null, null, 100) where id = '%s'$$, :'g', :'f1'),
  $$values ('a', '畫面壞了', 2)$$, '看得到使用者主動送出的內容');

-- 回覆 → 通知
select lives_ok(format($$select public.admin_resolve_feedback('%s', '%s', '  修好了  ')$$, :'g', :'f1'), '標成已處理並回覆');
select throws_ok(format($$select public.admin_resolve_feedback('%s', '%s', '再一次')$$, :'g', :'f1'), 'P0001', 'feedback_handled', '不能處理兩次');
select lives_ok(format($$select public.admin_resolve_feedback('%s', '%s', '   ')$$, :'g', :'f3'), '沒寫回覆只改狀態');
select throws_ok(format($$select public.admin_resolve_feedback('%s', '%s', repeat('字', 301))$$, :'g', :'fx'), '22023', 'invalid_input', '回覆最多 300 字');
select is((select count(*)::int from public.admin_list_feedback(:'g', 'done')), 2, '已處理的分開列');
select is((select count(*)::int from public.notifications where type = 'feedback_reply'), 1, '只有寫回覆的那一則有通知');
select is((select count(*)::int from public.admin_audit_logs where action = 'feedback.resolve'), 2, '兩次都留下操作紀錄');
select is((select count(*)::int from public.admin_audit_logs where detail::text like '%修好了%'), 0, '操作紀錄不含回覆的文字');

select tests.login_as(:'a');
select results_eq(
  format($$select type, actor_count, feedback_id from public.my_notifications() where type = 'feedback_reply'$$),
  format($$values ('feedback_reply', 0, '%s'::uuid)$$, :'f1'), '收到通知');
select is(public.has_unread_notifications(), true, '紅點亮');
select is((select reply from public.my_feedback(:'f1')), '修好了', '看得到回覆');
select tests.logout();
select tests.login_as(:'b');
select is((select count(*)::int from public.my_notifications() where type = 'feedback_reply'), 0, '別人沒有通知');
select tests.logout();

---------------------------------------------------------------------------
-- 推播要送的內容
---------------------------------------------------------------------------
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
  values (:'a', 'https://push.example.com/a', repeat('a', 80), repeat('b', 22), 'ios');
select results_eq(
  format($$select p ->> 'type', p ->> 'feedback_id', p ->> 'post_title'
    from (select public.push_prepare(id) as p from public.notifications where type = 'feedback_reply') x$$),
  format($$values ('feedback_reply', '%s', null::text)$$, :'f1'), '推播帶 feedback_id、不帶任何內容');

---------------------------------------------------------------------------
-- 截圖清理
---------------------------------------------------------------------------
-- 孤兒：選了但沒送出
insert into storage.objects (bucket_id, name) values ('feedback', format('users/%s/%s/1.webp', :'a', :'f2'));
select is((select count(*)::int from public.list_stale_feedback_screenshots()), 0, '剛上傳的不動');
update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'feedback';
select results_eq('select public.list_stale_feedback_screenshots()',
  format($$values ('users/%s/%s/1.webp')$$, :'a', :'f2'), '超過一天、沒有回報用到的才清；有回報的留著');

update public.feedback set handled_at = now() - interval '29 days' where id = :'f1';
select is((select count(*)::int from public.list_stale_feedback_screenshots()), 1, '已處理未滿 30 天還留著');
update public.feedback set handled_at = now() - interval '31 days' where id = :'f1';
select is((select count(*)::int from public.list_stale_feedback_screenshots()), 3, '滿 30 天要清');
select is(public.mark_feedback_screenshots_deleted(), 0, '檔案還在就不記');
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'feedback';
select is(public.mark_feedback_screenshots_deleted(), 1, '刪掉之後記下時間');
select isnt((select screenshots_deleted_at from public.feedback where id = :'f1'), null, '後台不再顯示截圖');

-- 刪帳號：回報、通知連動刪掉
delete from auth.users where id = :'a';
select is((select count(*)::int from public.feedback where id = :'f1'), 0, '回報跟著帳號刪掉');
select is((select count(*)::int from public.notifications where feedback_id is not null), 0, '通知也刪掉');

select * from finish();
rollback;
