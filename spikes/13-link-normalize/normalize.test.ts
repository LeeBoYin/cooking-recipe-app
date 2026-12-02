import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from './normalize.ts';

const key = (u: string) => {
  const r = normalize(u);
  return r.kind === 'key' || r.kind === 'url' ? r.key : r.kind;
};

test('YouTube 各種寫法對到同一個鍵值', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [
    `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `https://www.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&si=xyz&t=45s`, `https://m.youtube.com/watch?v=${id}&t=45`,
    `https://youtube.com/shorts/${id}?feature=share`, `https://www.youtube.com/embed/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`, `https://www.youtube.com/live/${id}`,
    `https://music.youtube.com/watch?v=${id}`, `HTTPS://WWW.YOUTUBE.COM/watch?v=${id}`,
  ]) assert.equal(key(u), `youtube:${id}`, u);
});
test('YouTube 不是影片的網址', () => {
  assert.equal(key('https://www.youtube.com/@someone'), 'invalid');
  assert.equal(key('https://www.youtube.com/watch?v=short'), 'invalid');
});
test('TikTok', () => {
  assert.equal(key('https://www.tiktok.com/@scout2015/video/6718335390845095173?_r=1&_t=abc'), 'tiktok:6718335390845095173');
  assert.equal(key('https://m.tiktok.com/v/6718335390845095173.html'), 'invalid'); // 舊式網址：交給伺服器轉址
  assert.equal(normalize('https://vm.tiktok.com/ZMabc/').kind, 'short');
  assert.equal(normalize('https://vt.tiktok.com/ZSabc/').kind, 'short');
  assert.equal(normalize('https://www.tiktok.com/t/ZTabc/').kind, 'short');
});
test('Instagram', () => {
  for (const u of [
    'https://www.instagram.com/p/CuKabc123/', 'https://instagram.com/p/CuKabc123/?igsh=xx',
    'https://www.instagram.com/someone/p/CuKabc123/', 'https://www.instagram.com/reel/CuKabc123/?utm_source=ig_web_copy_link',
  ]) assert.equal(key(u), 'instagram:CuKabc123', u);
});
test('Threads（.net 與 .com）', () => {
  assert.equal(key('https://www.threads.net/@zuck/post/C1abc?xmt=1'), 'threads:C1abc');
  assert.equal(key('https://www.threads.com/@zuck/post/C1abc'), 'threads:C1abc');
});
test('短網址要先轉址', () => {
  assert.equal(normalize('https://fb.watch/abc/').kind, 'short');
  assert.equal(normalize('https://xhslink.com/a/abc').kind, 'short');
});
test('其他網址洗掉追蹤參數', () => {
  assert.equal(key('https://example.com/recipe/?utm_source=x&fbclid=1&id=3#top'), 'https://example.com/recipe/?id=3');
  assert.equal(key('https://Example.com/recipe?b=2&a=1'), 'https://example.com/recipe?a=1&b=2');
  assert.equal(key('https://example.com/recipe/'), 'https://example.com/recipe');
});
test('不是網址', () => {
  assert.equal(key('煮啥'), 'invalid');
  assert.equal(key('javascript:alert(1)'), 'invalid');
});
