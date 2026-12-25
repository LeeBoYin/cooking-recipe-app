-- 菜名的比對用 pg_trgm 與字典，PGroonga 裝了但沒有任何索引或函式用到（04 ADR-02）
drop extension if exists pgroonga;
