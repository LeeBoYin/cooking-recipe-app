-- 菜名的比對用 pg_trgm 與字典，PGroonga 裝了但沒有任何函式用到（04 ADR-02）。
-- 測試專案還留著技術驗證（spikes/01-db-extensions.sql）建的索引，會擋住移除；只拿掉索引，表不動
drop index if exists public.spike_recipes_title_pgroonga;
drop extension if exists pgroonga;
