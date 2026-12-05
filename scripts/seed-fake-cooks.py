#!/usr/bin/env python3
"""本機的假資料：兩個朋友（阿美、阿傑）和 12 筆料理紀錄（含假照片）。

只對本機 Supabase（`pnpm db:start` 之後）。紀錄以各帳號的身分走 save_cook / publish_cook，
和 App 一樣經過資料庫的檢查；照片是程式畫的盤子，轉成三種尺寸的 WebP 傳到本機 Storage。
可以重跑：已經有的帳號、好友和紀錄會略過。需要 docker（OrbStack）、Supabase CLI、cwebp。

用法：pnpm db:fake
"""
import json, os, random, shutil, subprocess, sys, tempfile, time, uuid, urllib.request
from datetime import date, datetime, timedelta, timezone

API = 'http://127.0.0.1:54321'
DB = 'supabase_db_cooking-recipe-app'
WORK = tempfile.mkdtemp(prefix='zhusha-fake-')
DEV = '019a9f00-0000-7000-8000-000000000001'
MEI = '01a24497-b7a4-7b93-a55e-bfbe8df877a6'
JIE = '01a24497-b7c9-75e4-81d8-5a16a02deb8e'

def uuid7(offset_ms=0):
    ms = int(time.time() * 1000) + offset_ms
    r = random.getrandbits(74)
    v = (ms << 80) | (0x7 << 76) | ((r >> 62) << 64) | (0b10 << 62) | (r & ((1 << 62) - 1))
    return str(uuid.UUID(int=v))

def psql(sql):
    out = subprocess.run(['docker', 'exec', '-i', DB, 'psql', '-U', 'postgres',
                          '-At', '-v', 'ON_ERROR_STOP=1', '-q'], input=sql, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(out.stderr)
    return out.stdout.strip()

def q(s):
    return "'" + s.replace("'", "''") + "'"

def make_image(path, w, h, base):
    """一盤菜的樣子：木桌色漸層、白盤、中間一團主色。"""
    cx, cy, plate, food = w / 2, h / 2, min(w, h) * 0.42, min(w, h) * 0.28
    rows = bytearray()
    for y in range(h):
        for x in range(w):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if d < food:
                k = 1 - 0.35 * (d / food) + 0.08 * ((x * 7 + y * 13) % 5 - 2) / 2
                px = [min(255, max(0, int(c * k))) for c in base]
            elif d < plate:
                px = [245, 243, 238] if d < plate - max(2, w // 120) else [215, 210, 200]
            else:
                t = y / h
                px = [int(150 - 30 * t), int(110 - 25 * t), int(75 - 20 * t)]
            rows += bytes(px)
    ppm = path + '.ppm'
    with open(ppm, 'wb') as f:
        f.write(b'P6\n%d %d\n255\n' % (w, h) + rows)
    subprocess.run(['cwebp', '-quiet', '-q', '80', ppm, '-o', path], check=True)
    os.remove(ppm)

def service_key():
    out = subprocess.run(['supabase', 'status', '-o', 'env'], capture_output=True, text=True)
    for line in out.stdout.splitlines():
        if line.startswith('SERVICE_ROLE_KEY='):
            return line.split('=', 1)[1].strip('"')
    sys.exit('找不到本機的 service role key：先跑 pnpm db:start')

KEY = None

def upload(path, local):
    with open(local, 'rb') as f:
        data = f.read()
    req = urllib.request.Request(f'{API}/storage/v1/object/photos/{path}', data=data, method='POST', headers={
        'Authorization': f'Bearer {KEY}', 'apikey': KEY, 'Content-Type': 'image/webp', 'x-upsert': 'true'})
    urllib.request.urlopen(req).read()

def photo(user, base, portrait=False):
    pid = uuid7()
    w, h = (1200, 1600) if portrait else (1600, 1200)
    for suffix, scale in (('', 1), ('_feed', 1080 / 1600), ('_thumb', 400 / 1600)):
        local = os.path.join(WORK, f'{pid}{suffix}.webp')
        make_image(local, max(1, int(w * scale)), max(1, int(h * scale)), base)
        upload(f'users/{user}/{pid}{suffix}.webp', local)
        os.remove(local)
    return {'id': pid, 'width': w, 'height': h, 'caption': None, 'taken_at': None}

def as_user(user, body):
    claims = json.dumps({'sub': user, 'role': 'authenticated'})
    return psql(f"""begin;
select set_config('request.jwt.claims', {q(claims)}, true);
set local role authenticated;
{body}
commit;""")

COLORS = {
    '紅燒肉': (140, 55, 30), '番茄炒蛋': (225, 120, 40), '三杯雞': (120, 60, 25), '麻婆豆腐': (190, 50, 30),
    '滷肉飯': (110, 65, 35), '蔥油餅': (215, 170, 90), '味噌湯': (190, 150, 90), '咖哩飯': (205, 140, 40),
    '蛋炒飯': (230, 195, 90), '麻油雞': (150, 95, 50), '炒高麗菜': (140, 175, 90), '玉子燒': (240, 200, 70),
}

# (帳號, 菜名, 副標題, 內文, 幾天前, 照片數, 接著做哪一筆的索引, 改多少)
COOKS = [
    (MEI, '紅燒肉', '週末燉一鍋', '- 五花肉先汆燙再煎到出油\n- 冰糖炒糖色，醬油一次下\n- 小火燉 90 分鐘\n\n這次收汁收得剛好，配白飯很夠味。', 9, 3, None, None),
    (JIE, '番茄炒蛋', None, '番茄先炒軟再加一點水，蛋另外炒到半熟最後合在一起。\n下次想加洋蔥試試。', 8, 1, None, None),
    (DEV, '三杯雞', '颱風天', '1. 麻油爆薑片到捲起來\n2. 雞腿肉煎到表皮金黃\n3. 米酒、醬油、糖各一份\n4. 起鍋前九層塔\n\n砂鍋保溫效果很好。', 7, 2, None, None),
    (JIE, '麻婆豆腐', '辣一點', '用了郫縣豆瓣跟花椒粉，豆腐先用鹽水泡過比較不會碎。', 6, 2, None, None),
    (DEV, '紅燒肉', None, '照阿美的做法，糖色改用二砂，多加了滷蛋一起燉。\n顏色比較淡一點，但香氣不錯。', 5, 2, 0, 'tweak'),
    (MEI, '味噌湯', None, '昆布柴魚高湯，豆腐、海帶芽、蔥花。味噌關火前再下。', 4, 1, None, None),
    (JIE, '滷肉飯', '便當菜', '- 肥瘦三七的豬絞肉\n- 紅蔥頭酥自己炸\n- 加一顆八角就好\n\n隔天更好吃。', 3, 3, None, None),
    (DEV, '番茄炒蛋', None, '跟阿傑學的，多加了洋蔥和一點番茄醬，酸甜比較明顯。', 3, 1, 1, 'tweak'),
    (DEV, '蛋炒飯', '冰箱清一清', '隔夜飯、蛋、蔥、剩下的叉燒。大火快炒，粒粒分明。', 2, 1, None, None),
    (JIE, '咖哩飯', None, '日式咖哩塊加一點蘋果泥跟優格，馬鈴薯分兩次下，一半燉化一半保留口感。', 2, 2, None, None),
    (MEI, '玉子燒', '帶便當', '蛋液加了高湯和一點味醂，捲了四層。形狀還要再練。', 1, 1, None, None),
    (DEV, '麻油雞', None, '黑麻油小火煸老薑，全酒不加水。冬天喝很暖。', 0, 2, None, None),
]

def ensure_friends():
    """阿美、阿傑兩個帳號（不能登入），都和開發者是好友；他們兩個彼此不是好友。"""
    for uid, email, name in ((MEI, 'amei@zhusha.test', '阿美'), (JIE, 'ajie@zhusha.test', '阿傑')):
        psql(f"""do $$ begin
  if not exists (select 1 from auth.users where id = {q(uid)}) then
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', {q(uid)}, 'authenticated', 'authenticated', {q(email)}, '', now(),
      '{{"provider":"email","providers":["email"]}}', '{{}}', now(), now(), '', '', '', '');
    perform public.setup_new_user({q(uid)}, {q(name)});
  end if;
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
    values (least({q(DEV)}::uuid, {q(uid)}::uuid), greatest({q(DEV)}::uuid, {q(uid)}::uuid), 'accepted', {q(DEV)}, 'invite', now())
    on conflict (user_low_id, user_high_id) do nothing;
end $$;""")

def main():
    global KEY
    if not shutil.which('cwebp'):
        sys.exit('需要 cwebp：brew install webp')
    if not psql(f"select 1 from auth.users where id = {q(DEV)}"):
        sys.exit('找不到本機開發帳號：先跑 pnpm db:reset')
    KEY = service_key()
    random.seed(42)
    ensure_friends()
    made = []
    now = datetime.now(timezone.utc)
    for i, (user, title, sub, body, days, nphotos, cont, distance) in enumerate(COOKS):
        # 已經建過的（同一人、同菜名、同內文、已發佈）就沿用，不重複建
        found = psql(f"select id || '|' || version_id from public.cooks where user_id = {q(user)} and title = {q(title)} "
                     f"and body = {q(body)} and status = 'published' and deleted_at is null limit 1")
        if found:
            made.append(tuple(found.split('|')))
            print(f'{i + 1:2}. {title} 已經有了，略過')
            continue
        base = COLORS[title]
        photos = [photo(user, tuple(min(255, int(c * (1 - 0.06 * k))) for c in base), portrait=(k % 2 == 1))
                  for k in range(nphotos)]
        cook_id, version_id = uuid7(), uuid7()
        cooked = (date.today() - timedelta(days=days)).isoformat()
        fields = {'title': title, 'subtitle': sub, 'body': body, 'cooked_on': cooked, 'visibility': 'friends'}
        version = {'id': version_id, 'new': True}
        sources = None
        if cont is not None:
            src_cook, src_version = made[cont]
            fields['distance'] = distance
            sources = [{'kind': 'continue', 'source_cook_id': src_cook}]
        args = f"{q(cook_id)}::uuid, null, {q(json.dumps(fields, ensure_ascii=False))}::jsonb, {q(json.dumps(version))}::jsonb, {q(json.dumps(photos))}::jsonb"
        args += f", {q(json.dumps(sources))}::jsonb" if sources else ''
        as_user(user, f"select public.save_cook({args}) is not null;\nselect public.publish_cook({q(cook_id)}::uuid) is not null;")
        # 發佈時間分散到過去幾天（publish_cook 會設成現在）
        at = (now - timedelta(days=days, hours=random.randint(0, 10), minutes=random.randint(0, 59))).isoformat()
        psql(f"update public.cooks set published_at = {q(at)} where id = {q(cook_id)};\n"
             f"update public.posts set published_at = {q(at)} where id = {q(cook_id)};")
        made.append((cook_id, version_id))
        print(f'{i + 1:2}. {title}{"（接著做）" if cont is not None else ""} {cook_id}')

if __name__ == '__main__':
    try:
        main()
    finally:
        shutil.rmtree(WORK, ignore_errors=True)
