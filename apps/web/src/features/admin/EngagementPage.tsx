// 數據的「社群與參與」（02 N、14 第四節）：多少人在用、怎麼參與、社群多大、互動多不多、會不會回來；最下面是開工的門檻。
// 只有人數與次數，看不到是誰。
import { useState } from 'react';
import type { AdminEngagement } from '../../data/admin.ts';
import { formatDate, formatNumber, t } from '../../i18n/index.ts';
import { Distribution, MeterList, NumberTable, PeopleMeter, percent, Split, Tile, Tiles, TrendChart } from './charts.tsx';
import { average, change, ratio, recency, styles, useEngagement, type ActiveKind } from './engagement.ts';
import { GatesCard } from './GatesCard.tsx';
import { SectionSignals, SignalSummary } from './Signals.tsx';
import { Card, ErrorText } from './ui.tsx';

const KINDS = ['dau', 'wau', 'mau'] as const;
const DAY_BUCKETS = ['1', '2–3', '4–7', '8–14', '15+'] as const;
const FRIEND_BUCKETS = ['0', '1', '2', '3–5', '6–10', '11–20', '21+'] as const;
const STATES = ['installed', 'push', 'has_friend', 'invited'] as const;
const ACTIONS = ['cooked', 'wished', 'responded', 'continued'] as const;
const WEEKLY = ['cooks', 'wishes', 'reactions', 'comments'] as const;

const day = (value: string) => formatDate(value, { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const signed = (n: number) => formatNumber(n, { signDisplay: 'exceptZero' });
const orDash = (n: number | null) => (n === null ? '—' : formatNumber(n));
const pair = 'grid gap-x-8 gap-y-6 md:grid-cols-2';
// 小圖在手機上也並排，少捲一點
const smallPair = 'grid grid-cols-2 gap-x-4 gap-y-5 md:gap-x-8';

function Active({ e }: { e: AdminEngagement }) {
  const [kind, setKind] = useState<ActiveKind>('dau');
  const yesterday = e.daily.at(-2)?.dau;
  const week = change(e.daily, 'wau', 7);
  const month = change(e.daily, 'mau', 28);
  return (
    <Card title={t('admin.engage.active.title')}>
      <SectionSignals e={e} section="active" />
      <div className="flex flex-col gap-6">
        <Tiles>
          <Tile label={t('admin.engage.dau')} value={formatNumber(e.active.today)} note={yesterday === undefined ? null : t('admin.engage.yesterday', { n: formatNumber(yesterday) })} />
          <Tile label={t('admin.engage.wau')} value={formatNumber(e.active.week)} note={week === null ? null : t('admin.engage.change.week', { n: signed(week) })} />
          <Tile label={t('admin.engage.mau')} value={formatNumber(e.active.month)} note={month === null ? null : t('admin.engage.change.month', { n: signed(month) })} />
          <Tile label={t('admin.engage.openDays')} value={orDash(average(e.active.open_days, e.active.month))} note={t('admin.engage.openDays.note')} />
        </Tiles>
        <div>
          <div role="group" aria-label={t('admin.engage.trend.label')} className="mb-2 flex gap-1">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`min-h-10 rounded-card border-0 px-3 text-caption font-bold ${kind === k ? 'bg-brand-soft text-ink' : 'bg-transparent text-ink-muted'}`}
              >
                {t(`admin.engage.kind.${k}`)}
              </button>
            ))}
          </div>
          <TrendChart kind="line" title={t(`admin.engage.trend.${kind}`)} points={e.daily.map((d) => ({ label: day(d.day), value: d[kind] }))} />
        </div>
        <div className={pair}>
          <Split title={t('admin.engage.recency.title', { n: formatNumber(e.users) })} parts={recency(e).map((s) => ({ label: t(`admin.engage.recency.${s.id}`), n: s.n }))} />
          <Distribution title={t('admin.engage.days.title')} bars={DAY_BUCKETS.map((b, i) => ({ label: t('admin.engage.days.bucket', { n: b }), value: e.active.days[i] ?? 0 }))} />
        </div>
      </div>
    </Card>
  );
}

function Participation({ e }: { e: AdminEngagement }) {
  return (
    <Card title={t('admin.engage.join.title')}>
      <SectionSignals e={e} section="join" />
      <p className="m-0 mb-4 text-small text-ink-muted">{t('admin.engage.join.hint', { n: formatNumber(e.active.month) })}</p>
      <div className="flex flex-col gap-6">
        <Split title={t('admin.engage.style.title')} parts={styles(e).map((s) => ({ label: t(`admin.engage.style.${s.id}`), n: s.n }))} />
        <div className={smallPair}>
          <MeterList title={t('admin.engage.states')}>
            {STATES.map((id) => <PeopleMeter key={id} label={t(`admin.engage.item.${id}`)} n={e.active[id]} total={e.active.month} />)}
          </MeterList>
          <MeterList title={t('admin.engage.actions')}>
            {ACTIONS.map((id) => <PeopleMeter key={id} label={t(`admin.engage.item.${id}`)} n={e.active[id]} total={e.active.month} />)}
          </MeterList>
        </div>
      </div>
    </Card>
  );
}

function Community({ e }: { e: AdminEngagement }) {
  return (
    <Card title={t('admin.engage.community.title')}>
      <SectionSignals e={e} section="community" />
      <div className="flex flex-col gap-6">
        <Tiles>
          <Tile label={t('admin.engage.users')} value={formatNumber(e.users)} />
          <Tile label={t('admin.engage.friendAverage')} value={formatNumber(e.friends.average)} note={t('admin.engage.friendMedian', { n: formatNumber(e.friends.median) })} />
          <Tile label={t('admin.engage.friendships')} value={formatNumber(e.friendships)} />
          <Tile
            label={t('admin.engage.inviteAccepted')}
            value={formatNumber(e.invites.accepted)}
            note={t('admin.engage.inviteCreated', { n: formatNumber(e.invites.created), percent: percent(ratio(e.invites.accepted, e.invites.created)) })}
          />
        </Tiles>
        <Distribution title={t('admin.engage.friends.title')} bars={FRIEND_BUCKETS.map((b, i) => ({ label: t('admin.engage.friends.bucket', { n: b }), value: e.friends.buckets[i] ?? 0 }))} />
        <div className={smallPair}>
          <TrendChart kind="line" title={t('admin.engage.usersTrend')} points={e.weekly.map((w) => ({ label: t('admin.gates.weekFrom', { date: day(w.starts_on) }), value: w.users }))} />
          <TrendChart title={t('admin.engage.friendshipsTrend')} points={e.weekly.map((w) => ({ label: t('admin.gates.weekFrom', { date: day(w.starts_on) }), value: w.friendships }))} />
        </div>
      </div>
    </Card>
  );
}

function Interaction({ e }: { e: AdminEngagement }) {
  const { count, answered, responses } = e.shared_cooks;
  const perPerson = e.weekly.slice(-4).reduce((n, w) => n + w.reactions + w.comments, 0);
  return (
    <Card title={t('admin.engage.interaction.title')}>
      <SectionSignals e={e} section="interaction" />
      <div className="flex flex-col gap-6">
        <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
          <Tile
            label={t('admin.engage.answered')}
            value={count > 0 ? percent(ratio(answered, count)) : '—'}
            note={t('admin.engage.answered.note', { n: formatNumber(answered), total: formatNumber(count) })}
          />
          <Tile label={t('admin.engage.responses')} value={orDash(average(responses, count))} note={t('admin.engage.responses.note')} />
          <Tile label={t('admin.engage.perPerson')} value={orDash(average(perPerson, e.active.month))} note={t('admin.engage.perPerson.note')} />
        </ul>
        <div className={smallPair}>
          {WEEKLY.map((id) => (
            <TrendChart key={id} title={t(`admin.engage.weekly.${id}`)} points={e.weekly.map((w) => ({ label: t('admin.gates.weekFrom', { date: day(w.starts_on) }), value: w[id] }))} />
          ))}
        </div>
      </div>
    </Card>
  );
}

function Retention({ e }: { e: AdminEngagement }) {
  return (
    <Card title={t('admin.engage.retention.title')}>
      <SectionSignals e={e} section="retention" />
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.engage.retention.hint')}</p>
      {e.retention.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('admin.engage.retention.empty')}</p>
      ) : (
        <MeterList>
          {e.retention.map((r) => <PeopleMeter key={r.week} label={t('admin.engage.retention.week', { n: r.week })} n={r.returned} total={r.eligible} />)}
        </MeterList>
      )}
    </Card>
  );
}

function Numbers({ e }: { e: AdminEngagement }) {
  return (
    <>
      <NumberTable
        title={t('admin.engage.table.weekly')}
        head={[t('admin.engage.table.week'), ...WEEKLY.map((id) => t(`admin.engage.weekly.${id}`)), t('admin.engage.friendshipsTrend'), t('admin.engage.users')]}
        rows={e.weekly.toReversed().map((w) => [t('admin.gates.weekFrom', { date: day(w.starts_on) }), ...WEEKLY.map((id) => formatNumber(w[id])), formatNumber(w.friendships), formatNumber(w.users)])}
      />
      <NumberTable
        title={t('admin.engage.table.daily')}
        head={[t('admin.engage.table.day'), ...KINDS.map((k) => t(`admin.engage.kind.${k}`))]}
        rows={e.daily.toReversed().map((d) => [day(d.day), ...KINDS.map((k) => orDash(d[k]))])}
      />
    </>
  );
}

export function EngagementPage() {
  const q = useEngagement();
  const e = q.data;
  return (
    <div className="flex flex-col gap-4">
      {e ? (
        <>
          <p className="m-0 text-small text-ink-muted">
            {t('admin.engage.hint')}
            {e.first_open_on && t('admin.engage.since', { date: formatDate(e.first_open_on, { month: 'long', day: 'numeric', timeZone: 'UTC' }) })}
          </p>
          <SignalSummary e={e} />
          <Active e={e} />
          <Participation e={e} />
          <Community e={e} />
          <Interaction e={e} />
          <Retention e={e} />
        </>
      ) : (
        <Card>{q.isError ? <ErrorText error={q.error} /> : <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>}</Card>
      )}
      <GatesCard />
      {e && <Numbers e={e} />}
    </div>
  );
}
