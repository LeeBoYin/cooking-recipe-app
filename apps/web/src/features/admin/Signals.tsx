// 好壞的提醒（17〈後台的數據圖表〉）：一項一行，標籤用文字寫，不只靠顏色；怎麼判斷的收在下面，點開看。
import type { AdminEngagement } from '../../data/admin.ts';
import { formatNumber, t, tOr } from '../../i18n/index.ts';
import { percent } from './charts.tsx';
import { ratio } from './engagement.ts';
import { signals, withStatus, type Signal, type SignalSection, type SignalStatus } from './signals.ts';
import { Card } from './ui.tsx';

const TAG: Record<SignalStatus, string> = {
  good: 'border-ink text-ink',
  ok: 'border-line text-ink',
  watch: 'border-brand bg-brand-soft text-ink',
  few: 'border-line text-ink-muted',
};

// 參考標準的出處；沒有的是我們自己訂的
const SOURCES: Partial<Record<Signal['id'], string>> = {
  kept4: 'https://a16z.com/do-you-have-lightning-in-a-bottle-how-to-benchmark-your-social-app/',
  kept1: 'https://a16z.com/do-you-have-lightning-in-a-bottle-how-to-benchmark-your-social-app/',
  growth: 'https://a16z.com/do-you-have-lightning-in-a-bottle-how-to-benchmark-your-social-app/',
  push: 'https://batch.com/ressources/etudes/benchmark-notifications-push-crm-mobile',
  sharers: 'https://www.nngroup.com/articles/participation-inequality/',
};

function Row({ s, advice = true }: { s: Signal; advice?: boolean }) {
  const fact = t(`admin.signal.fact.${s.id}`, { n: formatNumber(s.n), of: formatNumber(s.of), percent: percent(ratio(s.n, s.of)) });
  return (
    <li className="flex items-start gap-2 py-1">
      <span className={`mt-px w-16 shrink-0 rounded-tag border border-solid py-0.5 text-center text-small font-bold ${TAG[s.status]}`}>{t(`admin.signal.status.${s.status}`)}</span>
      <span className="min-w-0 text-caption">
        <span className="font-bold">{t(`admin.signal.name.${s.id}`)}</span>
        {'：'}
        {s.status === 'few' ? t('admin.signal.few') : fact}
        {advice && s.status === 'watch' && <span className="text-ink-muted">{tOr(`admin.signal.advice.${s.id}`, '')}</span>}
      </span>
    </li>
  );
}

// 每一塊自己的判斷
export function SectionSignals({ e, section }: { e: AdminEngagement; section: SignalSection }) {
  const list = signals(e).filter((s) => s.section === section);
  return (
    <div className="mb-5">
      <ul className="m-0 list-none p-0">{list.map((s) => <Row key={s.id} s={s} />)}</ul>
      <details className="mt-1 text-small text-ink-muted">
        <summary className="cursor-pointer py-1">{t('admin.signal.basis')}</summary>
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
          {list.map((s) => (
            <li key={s.id}>
              <span className="font-bold">{t(`admin.signal.name.${s.id}`)}</span>
              {'：'}
              {t(`admin.signal.basis.${s.id}`)}
              {SOURCES[s.id] && (
                <a href={SOURCES[s.id]} target="_blank" rel="noreferrer" className="ml-1 text-ink underline underline-offset-4">{t('admin.signal.source')}</a>
              )}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// 「數據」最上面：最值得留意的和表現不錯的
export function SignalSummary({ e }: { e: AdminEngagement }) {
  const list = signals(e);
  const watch = withStatus(list, 'watch');
  const good = withStatus(list, 'good');
  const few = withStatus(list, 'few').length;
  return (
    <Card title={t('admin.signal.title')}>
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        <div>
          <h3 className="m-0 mb-1 text-caption font-bold">{t('admin.signal.watch', { n: watch.length })}</h3>
          {watch.length === 0 ? <p className="m-0 text-caption text-ink-muted">{t('admin.signal.noWatch')}</p> : <ul className="m-0 list-none p-0">{watch.map((s) => <Row key={s.id} s={s} />)}</ul>}
        </div>
        <div>
          <h3 className="m-0 mb-1 text-caption font-bold">{t('admin.signal.good', { n: good.length })}</h3>
          {good.length === 0 ? <p className="m-0 text-caption text-ink-muted">{t('admin.signal.noGood')}</p> : <ul className="m-0 list-none p-0">{good.map((s) => <Row key={s.id} s={s} />)}</ul>}
        </div>
      </div>
      <p className="m-0 mt-3 text-small text-ink-muted">
        {e.users < 100 && t('admin.signal.small', { n: formatNumber(e.users) })}
        {few > 0 && t('admin.signal.fewCount', { n: few })}
      </p>
    </Card>
  );
}

// 總覽：只列最值得留意的 3 項，整張卡片點進去看其他的
export function OverviewSignals({ e }: { e: AdminEngagement }) {
  const list = signals(e);
  const watch = withStatus(list, 'watch');
  return (
    <div className="mb-3">
      {watch.length > 0 && <ul className="m-0 list-none p-0">{watch.slice(0, 3).map((s) => <Row key={s.id} s={s} advice={false} />)}</ul>}
      <p className="m-0 mt-1 text-small text-ink-muted">
        {t('admin.signal.counts', { watch: watch.length, good: withStatus(list, 'good').length, ok: withStatus(list, 'ok').length, few: withStatus(list, 'few').length })}
      </p>
    </div>
  );
}
