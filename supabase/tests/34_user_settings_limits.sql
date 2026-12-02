-- 使用者設定的新欄位與系統設定的新上限（05 UserSettings、16 第三、四節）
begin;
select plan(15);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset

select is((select theme from public.user_settings where user_id = :'alice'), 'system', '外觀預設跟著手機');
select is((select default_visibility from public.user_settings where user_id = :'alice'), 'friends', '預設可見範圍是 friends');
select is((select share_wish_by_default from public.user_settings where user_id = :'alice'), true, '收進想做預設同時分享');
select is((select notify from public.user_settings where user_id = :'alice'), '{"schemaVersion": 1}'::jsonb, '通知開關預設都沒設定');

select tests.login_as(:'alice');
select lives_ok($$update public.user_settings set theme = 'dark', default_visibility = 'private', share_wish_by_default = false$$, '本人可以改自己的設定');
select lives_ok($$update public.user_settings set notify = '{"schemaVersion": 1, "comment": false, "adopted_your_cook": true}'$$, '關掉某一類通知');
select throws_ok($$update public.user_settings set notify = '{"schemaVersion": 1, "not_a_type": false}'$$, '23514', null, '通知開關的鍵只能是通知類型');
select throws_ok($$update public.user_settings set notify = '{"comment": false}'$$, '23514', null, '通知開關要帶 schemaVersion');
select throws_ok($$update public.user_settings set theme = 'purple'$$, '23514', null, '外觀只有三種');
select throws_ok($$update public.user_settings set default_visibility = 'public'$$, '23514', null, '可見範圍只有兩種');
select is((select count(*)::int from public.user_settings), 1, '只讀得到自己的設定');
select tests.logout();

select tests.login_as(:'bob');
select is((select theme from public.user_settings), 'system', '別人的設定沒被動到');
select tests.logout();

-- 系統設定的上限
select is((select max_photos_per_cook from public.app_config), 10, '一筆紀錄最多 10 張照片');
select throws_ok($$update public.app_config set max_photos_per_cook = 11$$, '23514', null, '張數上限最多 10');
select throws_ok($$update public.app_config set text_limits = '{"title": 40}'$$, '23514', null, '文字長度上限要帶齊所有欄位');

select * from finish();
rollback;
