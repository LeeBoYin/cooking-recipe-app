// 測試資料：直接在本機資料庫建假帳號、好友與朋友的紀錄。每次都是新的帳號，不清資料庫、可以重跑。
// 要以某個人的身分做的事（發紀錄、封鎖）走和 App 一樣的資料庫函式，一樣經過權限檢查。
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { newId } from '@zhusha/core';
import { backend } from './env.ts';

export const PASSWORD = 'zhusha-e2e-only';

export type User = { id: string; email: string; name: string };

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;

export function sql(statements: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', backend().dbContainer, 'psql', '-U', 'postgres', '-At', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: statements, encoding: 'utf8' },
  ).trim();
}

function asUser(user: User, body: string): string {
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated' });
  return sql(`begin;
select set_config('request.jwt.claims', ${q(claims)}, true);
set local role authenticated;
${body}
commit;`);
}

/** 建一個可以用 email＋密碼登入的帳號；onboarded: false 的人登入後會先走新手引導；
 * freshInviteCard: true 的人第一次發佈時會問要不要邀請朋友（會不會問還看全站有沒有額滿，所以預設當成問過了） */
export function createUser(displayName: string, { onboarded = true, freshInviteCard = false } = {}): User {
  const id = newId();
  // 名字加尾碼：同時在跑的測試不會看到一樣的名字
  const tag = randomBytes(3).toString('hex');
  const user = { id, email: `e2e-${tag}@zhusha.test`, name: `${displayName}${tag}` };
  // 測試一直在建帳號：放大全站人數上限，額滿了不能邀請、邀請朋友卡片也不會出現
  sql(`
update public.app_config set max_users = 100000 where max_users < 100000;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', ${q(id)}, 'authenticated', 'authenticated', ${q(user.email)},
  extensions.crypt(${q(PASSWORD)}, extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
values (gen_random_uuid(), ${q(id)}, ${q(id)}, 'email',
  ${q(JSON.stringify({ sub: id, email: user.email, email_verified: true }))}, now(), now(), now());
select public.setup_new_user(${q(id)}, ${q(user.name)});
${freshInviteCard ? '' : `update public.user_settings set invite_card = jsonb_build_object('schemaVersion', 1, 'appearances', 1, 'closedAt', now()) where user_id = ${q(id)};`}
${onboarded ? `update public.user_settings set onboarding_completed_at = now() where user_id = ${q(id)};` : ''}
`);
  return user;
}

/** inviter 邀請了 other，兩個人成為好友（和邀請連結註冊後的結果一樣） */
export function befriend(inviter: User, other: User) {
  sql(`insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
values (least(${q(inviter.id)}::uuid, ${q(other.id)}::uuid), greatest(${q(inviter.id)}::uuid, ${q(other.id)}::uuid),
  'accepted', ${q(inviter.id)}, 'invite', now());`);
}

/** from 送出好友邀請給 to，to 還沒回應 */
export function sendFriendRequest(from: User, to: User) {
  sql(`insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
values (least(${q(from.id)}::uuid, ${q(to.id)}::uuid), greatest(${q(from.id)}::uuid, ${q(to.id)}::uuid),
  'pending', ${q(from.id)}, 'friend_code');`);
}

/** 兩個人之間的好友關係：pending、accepted，沒有就是空字串 */
export function friendRequestState(a: User, b: User): string {
  return sql(`select status from public.friendships
where user_low_id = least(${q(a.id)}::uuid, ${q(b.id)}::uuid) and user_high_id = greatest(${q(a.id)}::uuid, ${q(b.id)}::uuid);`);
}

/** other 是拿 inviter 的邀請連結加入的：成為好友，引導裡看得到邀請者的紀錄 */
export function invite(inviter: User, other: User) {
  const inviteId = newId();
  sql(`insert into public.invites (id, invited_by, status, accepted_at, accepted_user_id, accepted_via)
values (${q(inviteId)}, ${q(inviter.id)}, 'accepted', now(), ${q(other.id)}, 'google');
update public.user_profiles set invite_id = ${q(inviteId)} where user_id = ${q(other.id)};`);
  befriend(inviter, other);
}

/** 以 user 的身分發一筆紀錄（沒有照片檔：畫面上是佔位的底色）。
 * daysAgo：當成幾天前發佈的；同一天的 3 筆以上在動態上會收成一張卡片 */
export function publishCook(user: User, title: string, { visibility = 'friends', body = '', photoCount = 1, daysAgo = 0 } = {}): string {
  const cookId = newId();
  const fields = { title, subtitle: null, body, cooked_on: new Date().toISOString().slice(0, 10), visibility };
  const photos = Array.from({ length: photoCount }, () => ({ id: newId(), width: 800, height: 600, caption: null, taken_at: null }));
  const version = { id: newId(), new: true };
  // 照片檔要先在 Storage 裡才能發佈：只建檔案的資料列就夠了
  sql(`insert into storage.objects (bucket_id, name, owner_id)
select 'photos', 'users/${user.id}/' || id || s || '.webp', ${q(user.id)}
from unnest(array['', '_feed', '_thumb']) s, unnest(array[${photos.map((p) => q(p.id)).join(', ')}]) id;`);
  asUser(user, `select public.save_cook(${q(cookId)}::uuid, null, ${q(JSON.stringify(fields))}::jsonb,
  ${q(JSON.stringify(version))}::jsonb, ${q(JSON.stringify(photos))}::jsonb) is not null;
select public.publish_cook(${q(cookId)}::uuid) is not null;`);
  if (daysAgo) {
    const ago = `interval '${Math.floor(daysAgo)} days'`;
    sql(`update public.cooks set published_at = published_at - ${ago} where id = ${q(cookId)};
update public.posts set published_at = published_at - ${ago} where id = ${q(cookId)};`);
  }
  return cookId;
}

/** 以 user 的身分公開一筆紀錄，回傳公開連結的 token */
export function sharePublicly(user: User, cookId: string): string {
  return asUser(user, `select token from public.enable_public_share(${q(cookId)}::uuid);`).split('\n').at(-1)!;
}

/** 訪客在 author 的公開頁留名字「想加入」（走和 share 一樣的函式；不經過 Edge Function） */
export function requestToJoin(token: string, name: string) {
  sql(`select public.submit_join_request(${q(token)}, ${q(name)}, ${q(randomBytes(8).toString('hex'))});`);
}

/** 把 user 的邀請名額用完 */
export function useUpInvites(user: User) {
  const quota = Number(sql('select invite_quota from public.app_config;'));
  asUser(user, Array.from({ length: quota }, () => `select public.create_invite(${q(newId())}::uuid) is not null;`).join('\n'));
}

/** 清掉「想加入」的限速紀錄：本機每次跑的來源都一樣 */
export function resetJoinLimit() {
  sql('delete from public.join_request_attempts;');
}

/** 拿邀請連結用 Google 第一次登入（Google 沒辦法自動化：直接建帳號、走和 App 一樣的函式） */
export function signUpWithInvite(token: string, displayName: string) {
  const user = { id: newId(), email: `e2e-${randomBytes(3).toString('hex')}@zhusha.test`, name: displayName };
  sql(`insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', ${q(user.id)}, 'authenticated', 'authenticated', ${q(user.email)}, now(),
  '{"provider":"google","providers":["google"]}', ${q(JSON.stringify({ full_name: displayName }))}, now(), now());
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
values (gen_random_uuid(), ${q(user.id)}, ${q(user.id)}, 'google',
  ${q(JSON.stringify({ sub: user.id, email: user.email, full_name: displayName }))}, now(), now(), now());`);
  asUser(user, `select public.complete_google_signup(p_token => ${q(token)}, p_timezone => 'Asia/Taipei') is not null;`);
}

/** 以 user 的身分存一筆草稿（沒有發佈） */
export function draftCook(user: User, title: string): string {
  const cookId = newId();
  const fields = { title, subtitle: null, body: '', cooked_on: new Date().toISOString().slice(0, 10), visibility: 'friends' };
  const version = { id: newId(), new: true };
  asUser(user, `select public.save_cook(${q(cookId)}::uuid, null, ${q(JSON.stringify(fields))}::jsonb,
  ${q(JSON.stringify(version))}::jsonb, '[]'::jsonb) is not null;`);
  return cookId;
}

/** 給 user 一張大頭貼（只建 Storage 與資料列，沒有真的圖檔：簽得出網址，圖本身載不到） */
export function giveAvatar(user: User) {
  const id = newId();
  const path = `users/${user.id}/avatar/${id}.webp`;
  sql(`insert into storage.objects (bucket_id, name, owner_id) values ('photos', ${q(path)}, ${q(user.id)});
insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height)
values (${q(id)}, ${q(user.id)}, 'avatar', ${q(user.id)}, ${q(path)}, ${q(path)}, ${q(path)}, 400, 400);`);
}

/** 替 user 寫一句自我介紹 */
export function setBio(user: User, bio: string) {
  sql(`update public.user_identities set bio = ${q(bio)} where user_id = ${q(user.id)};`);
}

/** cook 是接著 source 做的（和接著做發佈後的結果一樣：來源那一列 kind 是 continue） */
export function continueFrom(cook: string, source: string) {
  sql(`insert into public.cook_sources (cook_id, kind, source_cook_id) values (${q(cook)}, 'continue', ${q(source)});`);
}

/** 作者刪掉一筆紀錄（進最近刪除） */
export function softDeleteCook(cook: string) {
  sql(`update public.cooks set deleted_at = now() where id = ${q(cook)};`);
}

/** 以 user 的身分在一則動態留言 */
export function addComment(user: User, postId: string, text: string) {
  sql(`insert into public.comments (id, post_id, user_id, text) values (${q(newId())}, ${q(postId)}, ${q(user.id)}, ${q(text)});`);
}

/** from 在 to 的動態留言（走和 App 一樣的函式，才會有通知），回傳 to 收到的通知 id */
export function commentAndNotify(from: User, to: User, postId: string, text: string): string {
  asUser(from, `select public.add_comment(${q(newId())}::uuid, ${q(postId)}::uuid, ${q(text)}) is not null;`);
  return sql(`select id from public.notifications where user_id = ${q(to.id)} and post_id = ${q(postId)} and type = 'comment';`);
}

export function isNotificationRead(id: string): boolean {
  return sql(`select read_at is not null from public.notifications where id = ${q(id)};`) === 't';
}

/** user 在一則動態按一個反應 */
export function addReaction(user: User, postId: string, kind: string) {
  sql(`insert into public.reactions (user_id, post_id, kind) values (${q(user.id)}, ${q(postId)}, ${q(kind)});`);
}

/** 把一筆紀錄的版本對到字典裡的一道菜，回傳那道菜的 id（想做也用同一道，才算同一道菜） */
export function giveDish(cookId: string): string {
  return sql(`update public.versions v set dish_id = d.id, dish_matched_by = 'dictionary'
from public.cooks c, (select id from public.dishes order by id limit 1) d
where c.id = ${q(cookId)} and v.id = c.version_id
returning d.id;`).split('\n')[0] ?? '';
}

/** 直接替 user 收一則想做（可以指定同一道菜，或從哪一筆紀錄收進來；doneDaysAgo 是 N 天前先標成做過了） */
export function addWish(
  user: User,
  title: string,
  { dishId = null as string | null, sourceCookId = null as string | null, shared = false, doneDaysAgo = null as number | null } = {},
): string {
  const id = newId();
  const doneAt = doneDaysAgo === null ? 'null' : `now() - interval '${Math.floor(doneDaysAgo)} days'`;
  sql(`insert into public.wishes (id, user_id, title, dish_id, source_cook_id, shared_to_feed, done_at)
values (${q(id)}, ${q(user.id)}, ${q(title)}, ${dishId ? q(dishId) : 'null'}, ${sourceCookId ? q(sourceCookId) : 'null'}, ${shared}, ${doneAt});`);
  return id;
}

/** 字典裡的一道菜（id 與名稱）：菜名打成這個名字，發紀錄時就對得到這道菜 */
export function firstDish(): { id: string; name: string } {
  const [id = '', name = ''] = sql('select id, name from public.dishes order by id limit 1;').split('|');
  return { id, name };
}

export function block(blocker: User, blocked: User) {
  asUser(blocker, `select public.block_user(${q(blocked.id)}::uuid) is not null;`);
}

/** 管理員把 user 最新的一則回報標成已處理並回覆（和後台按「已處理」走同一個資料庫函式） */
export function resolveFeedback(user: User, reply: string) {
  const admin = createUser('管理員');
  sql(`update public.user_profiles set role = 'system_admin' where user_id = ${q(admin.id)};
select public.admin_resolve_feedback(${q(admin.id)}::uuid,
  (select id from public.feedback where user_id = ${q(user.id)} order by created_at desc limit 1), ${q(reply)});`);
}

/** user 送出過的回報：文字、截圖張數、實際傳到 Storage 的檔案數 */
export function feedbackOf(user: User): string {
  return sql(`select f.message || '|' || f.screenshot_count || '|' || (
    select count(*) from storage.objects o where o.bucket_id = 'feedback' and o.name like 'users/' || f.user_id || '/' || f.id || '/%')
  from public.feedback f where f.user_id = ${q(user.id)};`);
}

/** 把 user「動態看到哪裡」倒回一天前：近況卡片只算之後發佈的朋友紀錄 */
export function rewindFeedRecap(user: User) {
  sql(`update public.user_settings set feed_recap_seen_at = now() - interval '1 day' where user_id = ${q(user.id)};`);
}

/** user 的「動態看到哪裡」（毫秒；還沒記過是 0） */
export function feedRecapSeenAt(user: User): number {
  return Number(sql(`select coalesce((extract(epoch from feed_recap_seen_at) * 1000)::bigint, 0) from public.user_settings where user_id = ${q(user.id)};`));
}

/** 讓 user 到了「加到主畫面」小卡的條件：註冊滿 3 天、打開過（這次是第 3 次）、from 剛剛回應過 */
export function readyForInstallCard(user: User, from: User) {
  sql(`alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles set created_at = now() - interval '4 days' where user_id = ${q(user.id)};
alter table public.user_profiles enable trigger set_timestamps;
update public.user_settings set prompt_cards =
  jsonb_build_object('schemaVersion', 1, 'opens', 2, 'openedAt', now() - interval '1 hour') where user_id = ${q(user.id)};
insert into public.notifications (user_id, type, actor_ids) values (${q(user.id)}, 'friend_request', array[${q(from.id)}::uuid]);`);
}

/** 安裝小卡在帳號裡記的狀態 */
export function installCardState(user: User): string {
  return sql(`select coalesce(prompt_cards->'install'->>'appearances', '0') || ':' || (coalesce(prompt_cards->'install' ? 'shownAt', false))::text
    from public.user_settings where user_id = ${q(user.id)};`);
}

/** user 的紅點「看到哪裡」：看過的那一則的 ID（還沒記過是空字串） */
export function feedSeenPost(user: User): string {
  return sql(`select coalesce(feed_seen_post_id::text, '') from public.user_settings where user_id = ${q(user.id)};`);
}
