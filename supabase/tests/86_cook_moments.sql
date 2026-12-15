-- 2-48 完成想做的慶祝與做菜的時刻（02 A〈發佈後的慶祝與做菜的時刻〉、16 publish_cook）
-- A 是發佈的人，B 是 A 的好友，X 不認識 A。
begin;
select plan(33);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('x@zhusha.test') as x \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

-- 建一份寫好（有菜名、一張照片）的草稿；回紀錄 id
create function tests.draft(p_title text, p_version uuid default null, p_sources jsonb default null, p_wish uuid default null)
returns uuid language plpgsql as $$
declare
  v_id uuid := private.uuid_v7();
  v_photo uuid := private.uuid_v7();
  v_version uuid := coalesce(p_version, private.uuid_v7());
  v_fields jsonb := jsonb_build_object('title', p_title);
begin
  reset role;
  insert into storage.objects (bucket_id, name)
    select 'photos', format('users/%s/%s%s.webp', auth.uid(), v_photo, s) from unnest(array['', '_feed', '_thumb']) s;
  set local role authenticated;
  if p_wish is not null then v_fields := v_fields || jsonb_build_object('wish_id', p_wish); end if;
  perform public.save_cook(v_id, null, v_fields,
    jsonb_build_object('id', v_version, 'new', p_version is null),
    jsonb_build_array(jsonb_build_object('id', v_photo, 'width', 100, 'height', 100)), p_sources);
  return v_id;
end;
$$;
grant execute on function tests.draft(text, uuid, jsonb, uuid) to authenticated;

create function tests.publish(p_id uuid) returns jsonb language sql as
$$ select public.publish_cook(p_id)->'moment' $$;
grant execute on function tests.publish(uuid) to authenticated;

create function tests.continue_from(p_cook uuid) returns jsonb language sql as
$$ select jsonb_build_array(jsonb_build_object('kind', 'continue', 'source_cook_id', p_cook)) $$;
grant execute on function tests.continue_from(uuid) to authenticated;

---------------------------------------------------------------------------
-- 朋友 B 的兩筆紀錄與一則分享的想做
---------------------------------------------------------------------------
select tests.login_as(:'b');
select tests.draft('紅燒肉') as b1 \gset
select tests.publish(:'b1');
select tests.draft('滷肉飯') as b2 \gset
select tests.publish(:'b2');
select private.uuid_v7() as bw \gset
select public.add_wish(:'bw', '薑母鴨', p_shared => true);
select tests.logout();

---------------------------------------------------------------------------
-- 一般的紀錄：沒有時刻；同一版本第二次、第三次
---------------------------------------------------------------------------
select tests.login_as(:'a');
select private.uuid_v7() as v1 \gset
select tests.draft('番茄炒蛋', null, null, null) as c1 \gset
select version_id as v1 from public.cooks where id = :'c1' \gset
select is(tests.publish(:'c1'), 'null'::jsonb, '第一次做：沒有時刻');

select tests.draft('番茄炒蛋', :'v1') as c2 \gset
select tests.publish(:'c2') as m2 \gset
select is(:'m2'::jsonb->>'kind', 'second_time', '同一個版本第二次');
select is(:'m2'::jsonb->>'cooked_on', (select cooked_on::text from public.cooks where id = :'c1'), '帶第一次的日期');
select is(:'m2'::jsonb->>'thumb_path',
  (select thumb_path from public.photos where owner_id = :'c1' and owner_type = 'cook'), '帶第一次的代表照');
select is((public.publish_cook(:'c2'))->'moment', 'null'::jsonb, '重送不再回時刻');

select tests.draft('番茄炒蛋', :'v1') as c3 \gset
select is(tests.publish(:'c3'), 'null'::jsonb, '第三次沒有');

---------------------------------------------------------------------------
-- 想做做到了
---------------------------------------------------------------------------
-- 自己新增的想做
select private.uuid_v7() as w1 \gset
select public.add_wish(:'w1', '麻婆豆腐');
select tests.draft('麻婆豆腐', null, null, :'w1') as d1 \gset
select tests.publish(:'d1') as m1 \gset
select is(:'m1'::jsonb->>'kind', 'wish_done', '掛的想做第一次做出來');
select is(:'m1'::jsonb->>'wish_created_at' is not null, true, '帶想做的建立時間');
select is(:'m1'::jsonb->'source', 'null'::jsonb, '自己新增的沒有來源朋友');

-- 再做一次（同一版本、同一則想做）：不是 wish_done，輪到第二次
select version_id as vd from public.cooks where id = :'d1' \gset
select tests.draft('麻婆豆腐', :'vd', null, :'w1') as d2 \gset
select is(tests.publish(:'d2')->>'kind', 'second_time', '再做一次不算想做做到了');

-- 第一次的紀錄刪掉再做：同一則想做不再算第一次
select private.uuid_v7() as w2 \gset
select public.add_wish(:'w2', '宮保雞丁');
select tests.draft('宮保雞丁', null, null, :'w2') as e1 \gset
select tests.publish(:'e1');
select public.delete_cook(:'e1');
select tests.draft('宮保雞丁', null, null, :'w2') as e2 \gset
select is(tests.publish(:'e2'), 'null'::jsonb, '每則想做只播一次');

-- 先標成做過了、之後才寫：仍算第一次
select private.uuid_v7() as w3 \gset
select public.add_wish(:'w3', '蒸蛋');
select public.mark_wish_done(:'w3');
select tests.draft('蒸蛋', null, null, :'w3') as f1 \gset
select is(tests.publish(:'f1')->>'kind', 'wish_done', '先標記、後寫：第一次寫出來照樣播');

-- 從朋友分享的想做收進來的：同時帶接著做來源時，只播想做做到了
select private.uuid_v7() as w4 \gset
select public.add_wish(:'w4', '薑母鴨', p_source_wish_id => :'bw');
select tests.draft('薑母鴨', null, null, :'w4') as g1 \gset
select tests.publish(:'g1') as mg \gset
select is(:'mg'::jsonb->'source'->>'kind', 'wish', '來源是朋友分享的想做');
select is(:'mg'::jsonb->'source'->>'name', 'b', '帶朋友的暱稱');

---------------------------------------------------------------------------
-- 來源是朋友的紀錄的想做（沒有帶接著做來源）：想做做到了
---------------------------------------------------------------------------
select private.uuid_v7() as w6 \gset
select public.add_wish(:'w6', '紅燒肉', p_source_cook_id => :'b1');
select tests.draft('紅燒肉', null, null, :'w6') as i1 \gset
select tests.publish(:'i1') as mi \gset
select is(:'mi'::jsonb->>'kind', 'wish_done', '沒有接著做來源：想做做到了');
select is(:'mi'::jsonb->'source'->>'kind', 'cook', '來源是朋友的紀錄');
select is(:'mi'::jsonb->'source'->>'title', '紅燒肉', '帶那筆的菜名');
select is(:'mi'::jsonb->>'thumb_path',
  (select thumb_path from public.photos where owner_id = :'b1' and owner_type = 'cook'), '想做的縮圖是朋友紀錄的代表照');
select public.delete_cook(:'i1');

---------------------------------------------------------------------------
-- 接著朋友做（比想做做到了優先；想做照樣標成做過了）
---------------------------------------------------------------------------
select private.uuid_v7() as w5 \gset
select public.add_wish(:'w5', '紅燒肉', p_source_cook_id => :'b1');
select tests.draft('紅燒肉', null, tests.continue_from(:'b1'), :'w5') as h1 \gset
select tests.publish(:'h1') as mh \gset
select is(:'mh'::jsonb->>'kind', 'continued', '同時符合：接著朋友做優先');
select is(:'mh'::jsonb->>'thumb_path',
  (select thumb_path from public.photos where owner_id = :'b1' and owner_type = 'cook'), '翻面的縮圖是朋友那筆的代表照');
select is((select cooked_cook_id from public.wishes where id = :'w5'), :'h1'::uuid, '想做照樣標成做過了');

-- 每一次接著朋友做都播（不只第一次）
select tests.draft('滷肉飯', null, tests.continue_from(:'b2')) as h2 \gset
select is(tests.publish(:'h2')->>'kind', 'continued', '接著朋友做的第二筆也播');

-- 把有接著做來源的紀錄都刪掉，就又是第一筆
select public.delete_cook(:'h1');
select public.delete_cook(:'h2');
select tests.draft('滷肉飯', null, tests.continue_from(:'b2')) as h3 \gset
select tests.publish(:'h3') as m3 \gset
select is(:'m3'::jsonb->>'kind', 'continued', '接著朋友做');
select is(:'m3'::jsonb->>'friend_name', 'b', '朋友的暱稱');
select is(:'m3'::jsonb->>'friend_id', :'b', '朋友的 id');
select is(:'m3'::jsonb->>'thumb_path',
  (select thumb_path from public.photos where owner_id = :'b2' and owner_type = 'cook'), '朋友那筆的代表照');

-- 接在已經有紀錄的版本後面：接著做記成收下（adopt），照樣算
select public.delete_cook(:'h3');
select tests.draft('滷肉飯', :'v1', tests.continue_from(:'b2')) as h4 \gset
select is(tests.publish(:'h4')->>'kind', 'continued', '記成 adopt 的也算');
select is((select kind from public.cook_sources where cook_id = :'h4'), 'adopt', '（來源確實記成 adopt）');

-- 回傳的紀錄欄位原樣還在（舊版 App）
select tests.draft('炒青菜') as k1 \gset
select public.publish_cook(:'k1') as r \gset
select is(:'r'::jsonb->>'id', :'k1', '回傳原本的 id');
select is(:'r'::jsonb->>'status', 'published', '回傳原本的欄位');
select is(:'r'::jsonb ? 'moment', true, '多一個 moment');
select tests.logout();

-- 不認識的人看不到紀錄：認不得的名字不給（直接呼叫內部函式）
select is(private.moment_name(:'x', :'a'), null, '匿名的人沒有名字');
select is(private.moment_name(:'b', :'a'), 'a', '好友有名字');

select * from finish();
rollback;
