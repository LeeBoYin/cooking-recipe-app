import { assertEquals } from 'jsr:@std/assert@1';
import {
  buildInviteOgTags,
  escapeHtml,
  extractInviteToken,
  normalizeInviterName,
  rewriteOgHtml,
} from './invite-og.ts';

Deno.test('extractInviteToken：只接受單層合法長度的邀請 token', () => {
  const tok = 'eVXUfTXDWI4akzLR3-j-RiRkYQBu0jqiCtu1wuHDFCo';
  assertEquals(extractInviteToken(`/invite/${tok}`), tok);
  assertEquals(extractInviteToken(`/invite/${tok}/`), tok);
  assertEquals(extractInviteToken('/invite/short'), null);
  assertEquals(extractInviteToken(`/invite/${tok}/extra`), null);
  assertEquals(extractInviteToken('/'), null);
  assertEquals(extractInviteToken('/invite/%E0%A4%A'), null);
});

Deno.test('normalizeInviterName 與 escapeHtml', () => {
  assertEquals(normalizeInviterName('  阿美  '), '阿美');
  assertEquals(normalizeInviterName('   '), null);
  assertEquals(normalizeInviterName(null), null);
  assertEquals(escapeHtml('A"B<C>&\''), 'A&quot;B&lt;C&gt;&amp;&#39;');
});

Deno.test('buildInviteOgTags：有邀請者暱稱時帶入文案，沒有時退回通用邀請文案', () => {
  const tok = 'eVXUfTXDWI4akzLR3-j-RiRkYQBu0jqiCtu1wuHDFCo';
  assertEquals(buildInviteOgTags('https://tsu-siann.today/', tok, '阿美'), {
    title: '阿美邀請你一起用「今仔日煮啥」',
    description: '只給朋友看的料理小地方。點進來看看阿美最近煮了什麼，一起把菜越做越好。',
    url: `https://tsu-siann.today/invite/${tok}`,
  });
  assertEquals(buildInviteOgTags('https://tsu-siann.today', tok, null), {
    title: '一起用「今仔日煮啥」',
    description: '只給朋友看的料理小地方。記下自己做的每一次，也看朋友今天煮了什麼。',
    url: `https://tsu-siann.today/invite/${tok}`,
  });
});

Deno.test('buildInviteOgTags：英文暱稱和中文之間有空格', () => {
  const tags = buildInviteOgTags('https://tsu-siann.today', '1234567890abcdef', 'Alex');
  assertEquals(tags.title, 'Alex 邀請你一起用「今仔日煮啥」');
  assertEquals(tags.description, '只給朋友看的料理小地方。點進來看看 Alex 最近煮了什麼，一起把菜越做越好。');
});

Deno.test('rewriteOgHtml：改寫標題、description 與 og meta，防 XSS 且不誤解 $ 符號', () => {
  const sample = `<!doctype html><html><head>
    <title>今仔日煮啥</title>
    <meta name="description" content="預設說明" />
    <meta property="og:title" content="一起用「今仔日煮啥」" />
    <meta property="og:description" content="預設 OG 說明" />
    <meta property="og:url" content="https://tsu-siann.today/" />
    <meta property="og:image" content="https://tsu-siann.today/og-v3.png" />
  </head><body></body></html>`;

  const tags = buildInviteOgTags('https://tsu-siann.today', '1234567890abcdef', 'A$1"<b>美');
  const out = rewriteOgHtml(sample, tags);

  assertEquals(out.includes('<title>A$1&quot;&lt;b&gt;美邀請你一起用「今仔日煮啥」</title>'), true);
  assertEquals(
    out.includes('<meta property="og:title" content="A$1&quot;&lt;b&gt;美邀請你一起用「今仔日煮啥」" />'),
    true,
  );
  assertEquals(
    out.includes(
      '<meta property="og:description" content="只給朋友看的料理小地方。點進來看看 A$1&quot;&lt;b&gt;美最近煮了什麼，一起把菜越做越好。" />',
    ),
    true,
  );
  assertEquals(
    out.includes('<meta property="og:url" content="https://tsu-siann.today/invite/1234567890abcdef" />'),
    true,
  );
  // og:image 維持不變
  assertEquals(out.includes('<meta property="og:image" content="https://tsu-siann.today/og-v3.png" />'), true);
});

Deno.test('rewriteOgHtml 與真實的 apps/web/index.html 標籤格式完全相容', async () => {
  const html = await Deno.readTextFile(new URL('../../apps/web/index.html', import.meta.url));
  const tok = 'eVXUfTXDWI4akzLR3-j-RiRkYQBu0jqiCtu1wuHDFCo';
  const tags = buildInviteOgTags('https://tsu-siann.today', tok, '阿美');
  const out = rewriteOgHtml(html, tags);

  assertEquals(out.includes('<title>阿美邀請你一起用「今仔日煮啥」</title>'), true);
  assertEquals(
    out.includes('<meta name="description" content="只給朋友看的料理小地方。點進來看看阿美最近煮了什麼，一起把菜越做越好。" />'),
    true,
  );
  assertEquals(
    out.includes('<meta property="og:title" content="阿美邀請你一起用「今仔日煮啥」" />'),
    true,
  );
  assertEquals(
    out.includes('<meta property="og:description" content="只給朋友看的料理小地方。點進來看看阿美最近煮了什麼，一起把菜越做越好。" />'),
    true,
  );
  assertEquals(
    out.includes(`<meta property="og:url" content="https://tsu-siann.today/invite/${tok}" />`),
    true,
  );
  assertEquals(out.includes('<meta property="og:image" content="%VITE_PUBLIC_ORIGIN%/og-v3.png" />'), true);
});
