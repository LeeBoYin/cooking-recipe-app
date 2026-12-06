import { assertEquals } from 'jsr:@std/assert@1';
import { isExpiringUrl } from './thumbnail.ts';

Deno.test('網址帶到期時間的參數才算會過期', () => {
  assertEquals(isExpiringUrl('https://scontent.fsin11-1.fna.fbcdn.net/v/a.jpg?stp=x&oh=1&oe=6938F4E4'), true);
  assertEquals(isExpiringUrl('https://p16-sign.tiktokcdn.com/a.jpeg?x-expires=1733500800&x-signature=abc'), true);
  assertEquals(isExpiringUrl('https://bucket.s3.amazonaws.com/a.jpg?X-Amz-Expires=3600&X-Amz-Signature=a'), true);
  assertEquals(isExpiringUrl('https://d1.cloudfront.net/a.jpg?Expires=1733500800&Signature=a'), true);
  assertEquals(isExpiringUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'), false);
  assertEquals(isExpiringUrl('https://icook.tw/a.jpg?w=400'), false);
  assertEquals(isExpiringUrl('not a url'), false);
});
