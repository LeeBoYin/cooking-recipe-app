-- 權限總檢查（2-80，L0 架構健檢第 5 項）：其他測試一支一支函式測，這裡一次看整個資料庫。
-- 新增或改了函式、表的權限，這裡會失敗，提醒你確認是不是故意的：
--   * 要給 App 呼叫的新函式：加進下面的白名單（名稱和參數型別要一模一樣）。
--   * 不給 App 呼叫的：migration 裡 revoke execute … from public, anon, authenticated（private 的也要）。
begin;
select plan(9);

-- 自己的函式（排除擴充套件帶進來的）
create temp view own_functions as
  select p.oid, n.nspname, p.oid::regprocedure::text as signature, p.prosecdef, p.proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

-- 1. 沒登入只能呼叫 log_error（登入前的錯誤也要記得到）
select set_eq(
  $$ select signature from own_functions where nspname = 'public' and has_function_privilege('anon', oid, 'execute') $$,
  array['log_error(text,text,text,text,text)'],
  '沒登入能呼叫的函式只有白名單上的'
);

-- 2. 登入後能呼叫的 public 函式（PostgREST 只開放 public）
select set_eq(
  $$ select signature from own_functions where nspname = 'public' and has_function_privilege('authenticated', oid, 'execute') $$,
  array[
    'add_comment(uuid,uuid,text,uuid)',
    'add_wish(uuid,text,text,uuid,text,uuid,boolean,text,uuid,uuid[])',
    'avatar_paths(uuid[])',
    'befriend_via_invite(text)',
    'block_user(uuid)',
    'can_import_google_avatar()',
    'close_invite_card()',
    'close_prompt_card(text,boolean)',
    'close_suggestion_card()',
    'comment_hearts(uuid)',
    'comment_reactors(uuid)',
    'complete_google_signup(text,text,text)',
    'cook_also_cooked_list(uuid,date,uuid,integer)',
    'cook_my_cooked_list(uuid,date,uuid,integer)',
    'cook_my_cooked(uuid)',
    'cook_my_wish(uuid)',
    'cook_page_extras(uuid)',
    'cook_uses(uuid)',
    'create_invite(uuid,text,text,boolean,uuid)',
    'create_wish_collection(uuid,text)',
    'delete_comment(uuid)',
    'delete_cook(uuid)',
    'delete_wish_collection(uuid)',
    'delete_wish(uuid)',
    'deletion_retention_days()',
    'discard_draft(uuid,timestamp with time zone)',
    'draft_expiry()',
    'dish_name_in_text(text)',
    'enable_public_share(uuid)',
    'open_share_link(text)',
    'accept_join_request(uuid,uuid)',
    'dismiss_join_request(uuid)',
    'my_join_requests()',
    'dismiss_friend_suggestion(uuid)',
    'feed_page(timestamp with time zone,uuid,integer)',
    'feed_recap_peek()',
    'feed_recap()',
    'feed_status()',
    'find_by_friend_code(text)',
    'friend_suggestions()',
    'has_new_suggestions()',
    'has_unread_notifications()',
    'mark_suggestions_seen()',
    'hide_welcome_post(uuid)',
    'invite_card()',
    'mark_feed_seen(uuid)',
    'prompt_card(text,boolean)',
    'show_prompt_card(text)',
    'show_suggestion_card()',
    'suggestion_card()',
    'log_error(text,text,text,text,text)',
    'look_invite_suggestions(uuid,uuid)',
    'mark_feed_recap_seen()',
    'mark_notifications_read(uuid[])',
    'mark_notifications_seen()',
    'mark_wish_done(uuid)',
    'mutual_friends_preview(uuid)',
    'my_blocks()',
    'my_dishes()',
    'my_feedback(uuid)',
    'my_friend_cards()',
    'my_friend_code()',
    'my_friend_requests()',
    'my_friends()',
    'my_inviter()',
    'my_invites()',
    'my_notifications(timestamp with time zone,uuid,integer)',
    'my_sent_friend_requests()',
    'my_wish_collections()',
    'my_wish_list()',
    'person_dishes(uuid)',
    'person_page(uuid)',
    'person_wishes(uuid,timestamp with time zone,uuid,integer)',
    'post_card(uuid)',
    'post_reactors(uuid)',
    'post_social(uuid[])',
    'publish_cook(uuid,timestamp with time zone,jsonb)',
    'regenerate_friend_code()',
    'remove_friend(uuid)',
    'rename_wish_collection(uuid,text)',
    'respond_friend_request(uuid,boolean)',
    'restore_cook(uuid)',
    'restore_wish_collection(uuid)',
    'restore_wish(uuid)',
    'revoke_invite(uuid)',
    'save_cook(uuid,timestamp with time zone,jsonb,jsonb,jsonb,jsonb,uuid[])',
    'seasonal_card_months()',
    'seasonal_card_page(integer,integer)',
    'send_friend_request_by_code(text)',
    'send_friend_request(uuid)',
    'set_avatar(uuid)',
    'set_friend_look_muted(uuid,boolean)',
    'set_friend_muted(uuid,boolean)',
    'set_share_preview(uuid,uuid)',
    'set_version_label(uuid,text)',
    'set_wish_shared(uuid,boolean,text)',
    'shared_dishes(uuid,text,integer,jsonb)',
    'star_cook(uuid,uuid)',
    'stop_public_share(uuid)',
    'submit_feedback(uuid,text,text,integer,text,text,boolean)',
    'subscribe_push(text,text,text,text)',
    'suggest_dish_names(text,integer)',
    'text_limits()',
    'toggle_comment_reaction(uuid,text)',
    'toggle_reaction(uuid,text)',
    'unblock_user(uuid)',
    'unmark_wish_done(uuid)',
    'unsubscribe_push(text)',
    'update_comment(uuid,text)',
    'update_cook(uuid,timestamp with time zone,jsonb,jsonb,jsonb)',
    'update_wish_collection_items(uuid,uuid[],uuid[])',
    'version_history(uuid)',
    'wish_companions(uuid)',
    'wish_list_social(uuid[])'
  ],
  '登入後能呼叫的函式都在白名單上（新函式要加進來，不給呼叫的要 revoke）'
);

-- 3. 每個函式都把 search_path 設成空的（SECURITY DEFINER 不設會被換掉表名；其他的一起管，免得 Supabase 安全建議出現警告）
select is_empty(
  $$ select signature from own_functions
     where not coalesce('search_path=""' = any(proconfig), false) $$,
  'public、private 的函式都設了 search_path = 空的'
);

-- 4. 表、序號的權限：除了 SELECT，anon、authenticated（包含 PUBLIC）只有下面這些
create temp view write_grants as
  select c.relname::text as rel, a.privilege_type::text as priv, '*'::text as col
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  where n.nspname in ('public', 'private')
    and a.grantee in (0, to_regrole('anon'), to_regrole('authenticated'))
    and a.privilege_type <> 'SELECT'
  union all
  select c.relname::text, a.privilege_type::text, att.attname::text
  from pg_attribute att
  join pg_class c on c.oid = att.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(att.attacl) a
  where n.nspname in ('public', 'private')
    and a.grantee in (0, to_regrole('anon'), to_regrole('authenticated'))
    and a.privilege_type <> 'SELECT';

select set_eq(
  $$ select rel, priv, col from write_grants $$,
  $$ values
    ('notifications', 'DELETE', '*'),
    ('notifications', 'UPDATE', 'read_at'),
    ('push_subscriptions', 'DELETE', '*'),
    ('user_identities', 'UPDATE', 'bio'),
    ('user_identities', 'UPDATE', 'display_name'),
    ('user_settings', 'UPDATE', 'analytics_opt_out'),
    ('user_settings', 'UPDATE', 'default_visibility'),
    ('user_settings', 'UPDATE', 'feed_order'),
    ('user_settings', 'UPDATE', 'notify'),
    ('user_settings', 'UPDATE', 'onboarding_completed_at'),
    ('user_settings', 'UPDATE', 'onboarding_completed_steps'),
    ('user_settings', 'UPDATE', 'seen_hints'),
    ('user_settings', 'UPDATE', 'share_wish_by_default'),
    ('user_settings', 'UPDATE', 'show_suggestions'),
    ('user_settings', 'UPDATE', 'suggest_me'),
    ('user_settings', 'UPDATE', 'timezone'),
    ('wishes', 'UPDATE', 'note')
  $$,
  '除了讀，App 能直接改的只有這幾張表的這幾欄，其他都走函式'
);
select is_empty(
  $$ select rel from write_grants where priv in ('INSERT', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'USAGE') $$,
  'App 不能直接新增資料列，也不能用序號'
);

-- 5. 沒登入讀不到任何表
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private')
       and (has_table_privilege('anon', c.oid, 'select') or has_any_column_privilege('anon', c.oid, 'select')) $$,
  '沒登入讀不到 public、private 的任何表'
);

-- 6. private 的表登入後也讀不到
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind in ('r', 'p', 'v', 'm')
       and has_any_column_privilege('authenticated', c.oid, 'select') $$,
  'private 的表登入後也讀不到'
);

-- 7. public 的表都開了列層級安全（RLS），view 都以呼叫的人的權限執行
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'public 的表都開了 RLS'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
       and not coalesce('security_invoker=true' = any(c.reloptions), false)
       and has_table_privilege('authenticated', c.oid, 'select') $$,
  'App 讀得到的 view 都以呼叫的人的權限執行'
);

select * from finish();
rollback;
