// 後台的測試共用：建一個管理員、登入、完成兩步驟驗證，打開指定的後台頁。
import { createHmac } from 'node:crypto';
import type { Page } from '@playwright/test';
import { t } from '../src/i18n/index.ts';
import '../src/i18n/admin.ts';
import { createUser, sql } from './db.ts';
import { loginToApp } from './ui.ts';

// 驗證器 App 做的事：base32 的密鑰 → 這 30 秒的 6 位數
function totp(secret: string): string {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export async function openAdmin(page: Page, path: string) {
  const admin = createUser('後台');
  sql(`update public.user_profiles set role = 'system_admin' where user_id = '${admin.id}'`);
  await loginToApp(page, admin);
  await page.goto(path);
  const secret = await page.getByRole('button', { name: /^[A-Z2-7]{16,}$/ }).innerText();
  await page.getByLabel(t('admin.mfa.code')).fill(totp(secret));
  await page.getByRole('button', { name: t('admin.mfa.enroll.submit') }).click();
}
