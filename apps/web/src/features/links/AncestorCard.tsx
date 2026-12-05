import { useState } from 'react';
import { youtubeEmbedUrl } from '@zhusha/core';
import { t } from '../../i18n/index.ts';
import type { Ancestor } from '../../data/links.ts';
import { Icon } from '../shell/Icon.tsx';
import { Tag } from '../../ui/Tag.tsx';

const KIND_LABEL = {
  video: () => t('link.kind.video'),
  article: () => t('link.kind.article'),
  post: () => t('link.kind.post'),
  link: () => t('link.kind.link'),
} as const;

// 17〈祖先卡片（連結卡片）〉：透明底、1px line 外框。兩種大小：
// - compact（預設）：左邊 72×54 縮圖，右邊標題、「網站名稱・類型」
// - large（動態上的想做）：上方滿版 16:9 縮圖，下面標題與網站名；沒有縮圖時退回 compact
// YouTube 平常只顯示縮圖，點了才在 App 裡載入播放器（youtube-nocookie.com）；
// 作者關掉嵌入、其他平台都是連結卡片，點了開原本的網頁或 App。外部連結一律 noopener noreferrer。
export function AncestorCard({
  ancestor,
  reference = false,
  size = 'compact',
}: {
  ancestor: Ancestor;
  reference?: boolean;
  size?: 'compact' | 'large';
}) {
  const [playing, setPlaying] = useState(false);
  const embedUrl = ancestor.embeddable && ancestor.kind === 'video' ? youtubeEmbedUrl(ancestor.key) : null;
  const title = ancestor.title ?? ancestor.domain;
  const subtitle = `${ancestor.site_name ?? ancestor.domain}・${(KIND_LABEL[ancestor.kind as keyof typeof KIND_LABEL] ?? KIND_LABEL.link)()}`;
  const large = size === 'large' && Boolean(ancestor.thumbnail_url);

  const text = (
    <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
      {reference && <Tag kind="type" className="self-start">{t('link.reference')}</Tag>}
      <span className="line-clamp-2 text-list font-bold text-ink">{title}</span>
      <span className="truncate text-small text-ink-muted">{subtitle}</span>
    </span>
  );
  const linkProps = { href: ancestor.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('link.open', { title }) };
  const frame = 'overflow-hidden rounded-card border border-solid border-line';
  const player = embedUrl && playing && (
    <iframe
      src={embedUrl}
      title={t('link.player', { title })}
      className="block aspect-video w-full border-0"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );

  if (large) {
    const thumb = (
      <span className="relative block aspect-video w-full bg-surface-2">
        <Thumb ancestor={ancestor} playIcon={ancestor.kind === 'video'} />
      </span>
    );
    return (
      <div className={`flex flex-col ${frame}`}>
        {player ||
          (embedUrl ? (
            <button type="button" onClick={() => setPlaying(true)} aria-label={t('link.play')} className="block w-full border-0 bg-transparent p-0">
              {thumb}
            </button>
          ) : (
            <a {...linkProps} tabIndex={-1} aria-hidden="true" className="block">
              {thumb}
            </a>
          ))}
        <a {...linkProps} className="flex p-2 no-underline">{text}</a>
      </div>
    );
  }

  if (player) {
    return (
      <div className={frame}>
        {player}
        <a {...linkProps} className="flex gap-3 p-2 no-underline">{text}</a>
      </div>
    );
  }
  const box = `flex w-full gap-3 p-2 text-left no-underline ${frame}`;
  const thumbBox = 'relative block h-[54px] w-[72px] shrink-0 overflow-hidden rounded-thumb bg-surface-2';
  if (embedUrl) {
    return (
      <div className={box}>
        <button type="button" onClick={() => setPlaying(true)} aria-label={t('link.play')} className={`${thumbBox} border-0 p-0`}>
          <Thumb ancestor={ancestor} playIcon />
        </button>
        <a {...linkProps} className="flex min-w-0 flex-1 no-underline">{text}</a>
      </div>
    );
  }
  return (
    <a {...linkProps} className={box}>
      <span className={thumbBox}>
        <Thumb ancestor={ancestor} playIcon={ancestor.kind === 'video'} />
      </span>
      {text}
    </a>
  );
}

// 縮圖；沒有縮圖或載入失敗時顯示連結圖示。縮圖來自外部網站，不送來源網址（no-referrer）
function Thumb({ ancestor, playIcon }: { ancestor: Ancestor; playIcon: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = ancestor.thumbnail_url;
  return (
    <>
      {src && !broken ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-ink-muted">
          <Icon name={ancestor.kind === 'video' ? 'play' : 'link'} size={28} />
        </span>
      )}
      {playIcon && src && !broken && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-scrim text-white">
            <Icon name="play" size={20} />
          </span>
        </span>
      )}
    </>
  );
}
