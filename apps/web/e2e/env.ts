// 端對端測試只對本機的 Supabase 跑：網址與金鑰向 `supabase status` 問，不讀 .env，
// 也不能指到雲端的專案。要用另一套本機資料庫時，設 E2E_SUPABASE_WORKDIR（放 supabase/ 的資料夾）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const workdir = path.resolve(process.env.E2E_SUPABASE_WORKDIR ?? path.join(import.meta.dirname, '../../..'));

type Backend = { url: string; publishableKey: string; secretKey: string; dbContainer: string };
let cached: Backend | undefined;

export function backend(): Backend {
  if (cached) return cached;
  const out = execFileSync('supabase', ['--workdir', workdir, 'status', '-o', 'env'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const env = new Map(
    out.split('\n').flatMap((line) => {
      const m = /^([A-Z_]+)="?(.*?)"?$/.exec(line);
      return m ? [[m[1]!, m[2]!] as const] : [];
    }),
  );
  const url = env.get('API_URL');
  const publishableKey = env.get('PUBLISHABLE_KEY');
  const secretKey = env.get('SECRET_KEY') ?? '';
  if (!url || !publishableKey) throw new Error('讀不到本機的 Supabase：先跑 pnpm db:start');
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error('端對端測試只能對本機的 Supabase 跑');
  }
  const projectId = /^project_id = "([^"]+)"/m.exec(readFileSync(path.join(workdir, 'supabase/config.toml'), 'utf8'))?.[1];
  cached = { url, publishableKey, secretKey, dbContainer: `supabase_db_${projectId}` };
  return cached;
}
