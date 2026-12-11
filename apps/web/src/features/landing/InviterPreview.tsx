import type { PreviewCook } from '../../data/invite.ts';
import { formatDate, t } from '../../i18n/index.ts';

// 受邀限定：邀請者最近做過的幾道菜（精簡預覽，最多 4 筆；份量克制、無資料時由外層省略）。
// 只顯示照片、菜名、日期與副標題，不含完整心得與任何其他朋友資料。
export function InviterPreview({
  inviterName,
  inviterAvatarUrl,
  cooks,
}: {
  inviterName: string | null;
  inviterAvatarUrl: string | null;
  cooks: PreviewCook[];
}) {
  if (cooks.length === 0) return null;
  const heading = inviterName
    ? t('landing.preview.title', { name: inviterName })
    : t('landing.preview.titleGeneric');

  return (
    <section
      aria-labelledby="landing-preview-heading"
      data-reveal=""
      className="landing-reveal -mx-5 flex flex-col gap-3.5 py-6"
    >
      <div className="flex items-center gap-2.5 pr-5 pl-7 sm:px-5">
        {inviterName && <InviterAvatar name={inviterName} url={inviterAvatarUrl} size={32} />}
        <div className="flex min-w-0 flex-col">
          <h3 id="landing-preview-heading" className="m-0 text-list font-bold text-ink">
            {heading}
          </h3>
          <p className="m-0 text-small text-ink-muted">{t('landing.preview.hint')}</p>
        </div>
      </div>

      <ul
        className="m-0 flex list-none snap-x snap-mandatory scroll-pl-7 gap-3 overflow-x-auto pr-5 pb-1 pl-7 [scrollbar-width:none] sm:scroll-pl-5 sm:px-5 [&::-webkit-scrollbar]:hidden"
        aria-label={heading}
      >
        {cooks.map((cook) => {
          const date = formatDate(cook.cookedOn, { month: 'long', day: 'numeric' });
          return (
            <li
              key={cook.id}
              data-reveal=""
              className="landing-card-motion w-[204px] shrink-0 snap-start overflow-hidden rounded-card bg-surface"
            >
              <div className="aspect-square w-full overflow-hidden bg-surface-2">
                <img
                  src={cook.photoUrl}
                  alt={cook.title}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </div>
              <div className="flex flex-col gap-0.5 px-3 py-2.5">
                <span className="truncate text-list font-bold text-ink">{cook.title}</span>
                <span className="truncate text-small text-ink-muted">
                  {cook.subtitle ? `${date}・${cook.subtitle}` : date}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// 邀請者頭像（未登入狀態用短效簽名網址；沒有圖片時顯示第一個字）
export function InviterAvatar({
  name,
  url,
  size = 40,
}: {
  name: string;
  url: string | null;
  size?: number;
}) {
  const initial = [...name.trim()][0] ?? '?';
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 font-bold text-ink"
    >
      {url ? (
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
