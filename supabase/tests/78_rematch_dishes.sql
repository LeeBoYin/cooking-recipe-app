-- 2-42 字典更新後重新比對（private.rematch_dishes，16〈字典（唯讀）〉）：程式比對出來的全部重算，
-- ai、admin 不動，結果空的保留原本的，只寫有變的；想做照菜名比對的重算、跟著來源的不重算
begin;
select plan(22);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset

-- 舊字典：一道「測試乳酪糕」，有一個之後會拿掉的別名
insert into public.dishes (id, origin, name, aliases, match_terms) values
  ('zz-cake', 'dictionary', '測試乳酪糕', '{舊叫法乳酪糕}', private.match_terms('測試乳酪糕', '{舊叫法乳酪糕}')),
  ('zz-other', 'dictionary', '別的測試菜', '{}', private.match_terms('別的測試菜', '{}'));

select private.uuid_v7() as v_suffix \gset
select private.uuid_v7() as v_exact \gset
select private.uuid_v7() as v_dropped \gset
select private.uuid_v7() as v_ai \gset
select private.uuid_v7() as v_admin \gset
select private.uuid_v7() as v_branch \gset
select private.uuid_v7() as v_branch_ai \gset
select private.uuid_v7() as v_draft \gset
select private.uuid_v7() as c_suffix \gset
select private.uuid_v7() as c_ai \gset
select private.uuid_v7() as c_draft \gset

-- 程式比對出來的（suffix、dictionary）、AI 認的、後台改的，與另開的版本
insert into public.versions (id, user_id, dish_id, dish_matched_by) values
  (:'v_suffix', :'alice', 'zz-cake', 'suffix'),
  (:'v_exact', :'alice', 'zz-cake', 'suffix'),
  (:'v_dropped', :'alice', 'zz-cake', 'dictionary'),
  (:'v_ai', :'alice', 'zz-cake', 'ai'),
  (:'v_admin', :'alice', 'zz-cake', 'admin'),
  (:'v_draft', :'alice', null, null);
insert into public.versions (id, user_id, dish_id, dish_matched_by, label, branched_from_version_id) values
  (:'v_branch', :'alice', 'zz-cake', 'suffix', '少糖版', :'v_suffix'),
  (:'v_branch_ai', :'alice', 'zz-other', 'ai', '另一種', :'v_suffix');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_suffix', :'alice', :'v_suffix', '焦香巴斯克測試乳酪糕', '2026-11-01', 'published', now() - interval '2 days'),
  (private.uuid_v7(), :'alice', :'v_suffix', '第二次做的測試乳酪糕', '2026-11-02', 'published', now()),
  (private.uuid_v7(), :'alice', :'v_exact', '巴斯克測試乳酪糕', '2026-11-01', 'published', now()),
  (private.uuid_v7(), :'alice', :'v_dropped', '舊叫法乳酪糕', '2026-11-01', 'published', now()),
  (:'c_ai', :'alice', :'v_ai', '巴斯克測試乳酪糕', '2026-11-01', 'published', now()),
  (private.uuid_v7(), :'alice', :'v_admin', '巴斯克測試乳酪糕', '2026-11-01', 'published', now()),
  (:'c_draft', :'alice', :'v_draft', '巴斯克測試乳酪糕', '2026-11-01', 'draft', null);

-- 想做：照菜名比對的、菜名之後對不到的、跟著來源版本的、來源版本還沒有一道菜的
select private.uuid_v7() as w_name \gset
select private.uuid_v7() as w_dropped \gset
select private.uuid_v7() as w_follow \gset
select private.uuid_v7() as w_src_none \gset
insert into public.wishes (id, user_id, title, dish_id) values
  (:'w_name', :'bob', '免烤巴斯克測試乳酪糕', 'zz-cake'),
  (:'w_dropped', :'bob', '舊叫法乳酪糕', 'zz-cake');
insert into public.wishes (id, user_id, title, dish_id, source_cook_id) values
  (:'w_follow', :'bob', '巴斯克測試乳酪糕', 'zz-cake', :'c_ai');

select is(private.rematch_dishes(), 0, '字典沒變：沒有要寫的');

-- 新字典：拆出「巴斯克測試乳酪糕」，舊的別名拿掉
insert into public.dishes (id, origin, name, aliases, match_terms) values
  ('zz-basque', 'dictionary', '巴斯克測試乳酪糕', '{}', private.match_terms('巴斯克測試乳酪糕', '{}'));
update public.dishes set aliases = '{}', match_terms = private.match_terms('測試乳酪糕', '{}') where id = 'zz-cake';

-- 來源版本還沒有一道菜的想做（版本的菜名對不到）
select private.uuid_v7() as v_none \gset
select private.uuid_v7() as c_none \gset
insert into public.versions (id, user_id) values (:'v_none', :'alice');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_none', :'alice', :'v_none', '看不出是什麼', '2026-11-01', 'published', now());
insert into public.wishes (id, user_id, title, dish_id, source_cook_id) values
  (:'w_src_none', :'bob', '朋友的巴斯克測試乳酪糕', 'zz-cake', :'c_none');

select ok(private.rematch_dishes() > 0, '重新比對回傳寫了幾筆');

-- 版本
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_suffix'), 'zz-basque:suffix',
  '拆菜後：suffix 的版本改對到新的那一道（用第一筆發佈的紀錄的菜名）');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_exact'), 'zz-basque:dictionary',
  '現在完全相同：改記 dictionary');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_dropped'), 'zz-cake:dictionary',
  '結果是空的（別名被拿掉）：保留原本的');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_ai'), 'zz-cake:ai', 'ai 的不動');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_admin'), 'zz-cake:admin', 'admin 的不動');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_branch'), 'zz-basque:suffix',
  '另開的版本跟著原版');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_branch_ai'), 'zz-other:ai',
  '另開的版本自己是 ai 的不動');
select is((select dish_id from public.versions where id = :'v_draft'), null, '只有草稿的版本沒有菜名可比，維持空著');
select is((select dish_id from public.versions where id = :'v_none'), null, '還是對不到的維持空著');
select is((select dish_id from public.posts where id = :'c_suffix'), 'zz-basque', '動態的 dish_id 一起改');
select is((select dish_id from public.posts where id = :'c_ai'), 'zz-cake', 'ai 的版本的動態不動');

-- 想做
select is((select dish_id from public.wishes where id = :'w_name'), 'zz-basque', '照菜名比對的想做改對到新的那一道');
select is((select dish_id from public.wishes where id = :'w_dropped'), 'zz-cake', '想做的結果是空的：保留原本的');
select is((select dish_id from public.wishes where id = :'w_follow'), 'zz-cake', '跟著來源版本的想做不用自己的菜名重算');
select is((select dish_id from public.wishes where id = :'w_src_none'), 'zz-basque', '來源版本還沒有一道菜：照自己的菜名重算');

select is(private.rematch_dishes(), 0, '再跑一次：結果一樣的不寫');

-- 匯入字典會呼叫重新比對；舊的函式拿掉了
select ok(position('rematch_dishes' in pg_get_functiondef('private.import_dictionaries(jsonb)'::regprocedure)) > 0,
  '匯入字典之後重新比對');
select hasnt_function('private', 'rematch_unmatched_versions', '舊的重新比對函式拿掉了');

-- 只在部署時執行，不開放給 App
select tests.login_as(:'alice');
select throws_ok($$select private.rematch_dishes()$$, '42501', null, 'App 不能呼叫重新比對');
select tests.logout();
set local role service_role;
select throws_ok($$select private.rematch_dishes()$$, '42501', null, 'service_role 也不能呼叫');
reset role;

select * from finish();
rollback;
