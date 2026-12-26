-- 產品事件白名單：後面的 migration 重新定義 private.product_event_names() 時不能漏掉別支加的事件。
-- 完整比對 packages/core 的每個事件在前端測試（apps/web/src/data/eventNames.test.ts）；這裡驗資料庫實際的函式。
begin;
select plan(7);

select ok('wish.marked_done' = any (private.product_event_names()), '白名單有 wish.marked_done（2-22）');
select ok('social.reactors_opened' = any (private.product_event_names()), '白名單有 social.reactors_opened（2-24）');
select ok('footprint.shared' = any (private.product_event_names()) and 'cook_card.shared' = any (private.product_event_names()), '白名單有料理足跡與圖卡的分享事件（2-51）');
select ok('profile_card.shared' = any (private.product_event_names()), '白名單有個人圖卡的分享事件（2-157）');
select ok('push.open' = any (private.product_event_names()), '白名單有 push.open（2-94）');
select ok('social.reaction' = any (private.product_event_names()) and 'wish.cooked' = any (private.product_event_names()), '原有的事件還在');
select is((select count(*)::int from unnest(private.product_event_names())), (select count(distinct n)::int from unnest(private.product_event_names()) n), '白名單沒有重複');

select * from finish();
rollback;
