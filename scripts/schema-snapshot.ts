// 從本機資料庫產生「只有結構」的快照 supabase/schema.sql。
// 函式每次都是用新的 migration 整支 create or replace，PR 只看得到一整支新函式；快照讓 PR 直接顯示改了哪幾行。
//
// 用法：pnpm db:schema          （寫到 supabase/schema.sql）
//       node scripts/schema-snapshot.ts <檔案>   （寫到別的地方，CI 用來比對）
//
// 資料庫套用的 migration 要和 supabase/migrations/ 完全一樣，不然停下來（本機常套著別的分支的 migration）。
// 儲存庫是公開的：只用 pg_dump --schema-only 和讀系統目錄，不讀任何資料表的內容。
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = readFileSync(`${root}supabase/config.toml`, 'utf8');
const projectId = /^project_id\s*=\s*"([^"]+)"/m.exec(config)?.[1];
const container = process.env.SCHEMA_DB_CONTAINER ?? `supabase_db_${projectId}`;

function inDb(command: string[]): string {
  return execFileSync('docker', ['exec', container, ...command], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function query(sql: string): string {
  return inDb(['psql', '-U', 'postgres', '-d', 'postgres', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql]).trimEnd();
}

const applied = query('select version from supabase_migrations.schema_migrations').split('\n');
const files = readdirSync(`${root}supabase/migrations`)
  .filter((name) => name.endsWith('.sql'))
  .map((name) => name.split('_')[0]);
const extra = applied.filter((v) => !files.includes(v));
const missing = files.filter((v) => !applied.includes(v));
if (extra.length || missing.length) {
  console.error('資料庫套用的 migration 和 supabase/migrations/ 不一樣，不能拿來產生快照。');
  if (extra.length) console.error(`  資料庫多了：${extra.join('、')}`);
  if (missing.length) console.error(`  資料庫少了：${missing.join('、')}`);
  console.error('用乾淨的資料庫產生（見 docs/16 第一節〈結構快照〉）。');
  process.exit(1);
}

// pg_dump 每次不同或和結構無關的行：版本、隨機的 \restrict 代碼、連線設定
const noise =
  /^(\\(un)?restrict .*|-- Dumped (from|by) .*|SET (statement_timeout|lock_timeout|idle_in_transaction_session_timeout|transaction_timeout|client_encoding|standard_conforming_strings|check_function_bodies|xmloption|client_min_messages|row_security|default_tablespace|default_table_access_method) = .*;|SELECT pg_catalog\.set_config\('search_path', '', false\);)\n/gm;

const dump = inDb([
  'pg_dump', '-U', 'postgres', '-d', 'postgres',
  '--schema-only', '--no-owner', '--schema=public', '--schema=private',
])
  .replace(noise, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// pg_dump 只選了 public、private，下面這些掛在外面的物件要另外從系統目錄讀
const extensions = query(`
  select format('CREATE EXTENSION %I WITH SCHEMA %I;', e.extname, n.nspname)
  from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname not in ('plpgsql', 'pgtap')
  order by e.extname collate "C"`);

const policies = query(`
  select format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s', policyname, schemaname, tablename,
           permissive, cmd, array_to_string(roles, ', '))
         || coalesce(E'\\n  USING (' || qual || ')', '')
         || coalesce(E'\\n  WITH CHECK (' || with_check || ')', '') || ';'
  from pg_catalog.pg_policies
  where schemaname not in ('public', 'private', 'cron') -- cron 的是 pg_cron 自帶的
  order by schemaname collate "C", tablename collate "C", policyname collate "C"`);

const triggers = query(`
  select pg_catalog.pg_get_triggerdef(t.oid) || ';'
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_proc p on p.oid = t.tgfoid
  join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal
    and n.nspname not in ('public', 'private') and pn.nspname in ('public', 'private')
  order by n.nspname collate "C", c.relname collate "C", t.tgname collate "C"`);

const publications = query(`
  select format('ALTER PUBLICATION %I ADD TABLE %I.%I;', pubname, schemaname, tablename)
  from pg_catalog.pg_publication_tables
  where schemaname in ('public', 'private')
  order by pubname collate "C", schemaname collate "C", tablename collate "C"`);

const section = (title: string, body: string) => (body ? `\n\n--\n-- ${title}\n--\n\n${body}` : '');

const header = `-- 由 pnpm db:schema 產生，不要手改；改結構要寫 migration。
-- 目前的完整結構，只給人看差異用，不會被執行。
-- 範圍：public 與 private 的全部結構與授權，加上 extension、其他 schema 上我們建的政策與觸發器、Realtime 的資料表。
-- 不含任何資料；Storage 的 bucket 設定和 pg_cron 的排程是資料列，也不在這裡，要看 migration。`;

const output =
  header +
  section('Extensions', extensions) +
  `\n\n${dump}` +
  section('其他 schema 上的政策', policies) +
  section('其他 schema 上的觸發器', triggers) +
  section('Realtime 的資料表', publications) +
  '\n';

const target = process.argv[2] ?? `${root}supabase/schema.sql`;
writeFileSync(target, output);
console.error(`寫好了：${target}`);
