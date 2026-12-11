import { assertEquals } from 'jsr:@std/assert@1';
import {
  buildInvitePreview,
  checkInviteState,
  clientIp,
  CODE_ALPHABET,
  collectPreviewPaths,
  generateInviteCode,
  hashCode,
  hashSource,
  hashToken,
  normalizeCode,
  parseAction,
  parseOpenBody,
  parseRawPreview,
  parseRedeemBody,
  toExternalStorageUrl,
  type InviteRow,
} from './invite.ts';

const NOW = new Date('2026-11-21T00:00:00Z');
const invite = (over: Partial<InviteRow> = {}): InviteRow => ({
  id: 'i', status: 'pending', expires_at: '2026-12-01T00:00:00Z', ...over,
});

Deno.test('hashToken 是小寫十六進位的 SHA-256', async () => {
  assertEquals(await hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

Deno.test('parseAction：只有 open、og 與 redeem_code', () => {
  assertEquals(parseAction({ action: 'open' }), 'open');
  assertEquals(parseAction({ action: 'og' }), 'og');
  assertEquals(parseAction({ action: 'redeem_code' }), 'redeem_code');
  assertEquals(parseAction({ action: 'signup' }), null);
  assertEquals(parseAction({ action: 'reset_password' }), null);
  assertEquals(parseAction({}), null);
  assertEquals(parseAction({ action: 'nope' }), null);
  assertEquals(parseAction(null), null);
});

Deno.test('generateInviteCode：6 碼、只用字母表、拒絕取樣', () => {
  for (let i = 0; i < 200; i++) {
    const c = generateInviteCode();
    assertEquals(c.length, 6);
    assertEquals([...c].every((ch) => CODE_ALPHABET.includes(ch)), true);
  }
  // 255 超過上限（248）會被丟掉，只取前面的合格位元組
  const bytes = [255, 254, 0, 1, 2, 3, 4, 5, 250, 31];
  let used = 0;
  const c = generateInviteCode((n) => {
    used++;
    return used === 1 ? new Uint8Array(bytes.concat(Array(n - bytes.length).fill(255))) : new Uint8Array(n).fill(0);
  });
  assertEquals(c, [0, 1, 2, 3, 4, 5].map((i) => CODE_ALPHABET[i]).join(''));
});

Deno.test('normalizeCode：容許空白、連字號與小寫', () => {
  assertEquals(normalizeCode('k7q 2mx'), 'K7Q2MX');
  assertEquals(normalizeCode(' K7Q-2MX '), 'K7Q2MX');
  assertEquals(normalizeCode('K7Q2M'), null);
  assertEquals(normalizeCode('K7Q2MXX'), null);
  assertEquals(normalizeCode('K7Q2M0'), null); // 0、O、1、I、L 不在字母表
  assertEquals(normalizeCode(123456), null);
  assertEquals(normalizeCode(undefined), null);
});

Deno.test('hashCode 與 hashSource 彼此、與 hashToken 都不同', async () => {
  const [a, b, c] = [await hashCode('K7Q2MX'), await hashSource('K7Q2MX'), await hashToken('K7Q2MX')];
  assertEquals(new Set([a, b, c]).size, 3);
  assertEquals(/^[0-9a-f]{64}$/.test(a), true);
});

Deno.test('clientIp：優先 cf-connecting-ip，其次 x-forwarded-for 第一個，最後 unknown', () => {
  assertEquals(clientIp(new Headers({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' })), '1.2.3.4');
  assertEquals(clientIp(new Headers({ 'x-forwarded-for': ' 5.6.7.8 , 10.0.0.1' })), '5.6.7.8');
  assertEquals(clientIp(new Headers()), 'unknown');
});

Deno.test('parseOpenBody、parseRedeemBody', () => {
  assertEquals(parseOpenBody({ token: 'x'.repeat(43) }), { ok: true, token: 'x'.repeat(43) });
  assertEquals(parseOpenBody({ token: 'short' }), { ok: false, error: 'invalid_invite' });
  assertEquals(parseRedeemBody({ code: 'k7q-2mx' }), { ok: true, code: 'K7Q2MX' });
  assertEquals(parseRedeemBody({ code: '' }), { ok: false, error: 'invalid_code' });
});

Deno.test('checkInviteState 不看 email', () => {
  assertEquals(checkInviteState(invite(), NOW), null);
  assertEquals(checkInviteState(invite({ status: 'accepted' }), NOW), 'invite_used');
  assertEquals(checkInviteState(null, NOW), 'invalid_invite');
});

Deno.test('邀請者精簡預覽：解析、收集路徑、轉換本機網址與缺少簽名網址時省略', () => {
  const raw = parseRawPreview({
    inviter_name: '阿美',
    inviter_avatar_path: 'users/u1/avatar/a1.webp',
    cooks: [
      { id: 'c1', title: '紅燒肉', subtitle: '冬至', cooked_on: '2026-11-20', feed_path: 'users/u1/p1_feed.webp', thumb_path: 'users/u1/p1_thumb.webp' },
      { id: 'c2', title: '番茄炒蛋', subtitle: null, cooked_on: '2026-11-18', feed_path: 'users/u1/p2_feed.webp', thumb_path: 'users/u1/p2_thumb.webp' },
      { invalid: true },
    ],
  });
  assertEquals(raw?.cooks.length, 2);
  assertEquals(collectPreviewPaths(raw!), ['users/u1/avatar/a1.webp', 'users/u1/p1_feed.webp', 'users/u1/p2_feed.webp']);

  const preview = buildInvitePreview(raw, {
    'users/u1/avatar/a1.webp': 'http://kong:8000/storage/v1/object/sign/photos/a1?token=x',
    'users/u1/p1_feed.webp': 'https://example.supabase.co/storage/v1/object/sign/photos/p1?token=y',
    // p2 故意缺簽名網址，應省略不讓圖片破圖
  });
  assertEquals(preview, {
    inviterName: '阿美',
    inviterAvatarUrl: 'http://127.0.0.1:54321/storage/v1/object/sign/photos/a1?token=x',
    previewCooks: [
      {
        id: 'c1',
        title: '紅燒肉',
        subtitle: '冬至',
        cookedOn: '2026-11-20',
        photoUrl: 'https://example.supabase.co/storage/v1/object/sign/photos/p1?token=y',
      },
    ],
  });
  assertEquals(buildInvitePreview(null, {}), { inviterName: null, inviterAvatarUrl: null, previewCooks: [] });
  assertEquals(toExternalStorageUrl('https://x.supabase.co/a'), 'https://x.supabase.co/a');
});
