// Netlify Edge Function：只攔截 /s/*（見 netlify.toml）。公開分享頁的預覽卡片與預覽圖，流程在 ../lib/share-og.ts。
import { handleShareRequest } from '../lib/share-og.ts';

interface EdgeContext {
  next: () => Promise<Response>;
}

function readEnv(key: string): string {
  const netlify = (globalThis as { Netlify?: { env?: { get(k: string): string | undefined } } }).Netlify;
  const fromNetlify = netlify?.env?.get(key);
  if (fromNetlify) return fromNetlify.trim();
  try {
    return Deno.env.get(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

export default async function handler(request: Request, context: EdgeContext): Promise<Response> {
  return await handleShareRequest(request, {
    next: () => context.next(),
    env: {
      supabaseUrl: readEnv('VITE_SUPABASE_URL'),
      publishableKey: readEnv('VITE_SUPABASE_PUBLISHABLE_KEY'),
      publicOrigin: readEnv('VITE_PUBLIC_ORIGIN'),
    },
    fetch,
  });
}
