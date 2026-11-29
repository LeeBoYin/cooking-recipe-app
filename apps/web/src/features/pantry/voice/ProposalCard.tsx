// 整理卡（17〈大廚的整理面板〉）：新增、修改、移除、加到購物清單四組。每一列預設勾著，可以取消；
// 新增與修改點開改放哪裡、標記、期限，購物清單點開改備註。
import { useState, type ReactNode } from 'react';
import { useIntl } from 'react-intl';
import { PANTRY_NOTE_MAX, type PantryProposal } from '@zhusha/core';
import type { StorageZone } from '@zhusha/ingredients';
import type { PantryItem } from '../../../data/pantry.ts';
import { shortDate } from '../dates.ts';
import { ItemOptions } from '../ItemOptions.tsx';
import { displayName } from '../labels.ts';
import { ZoneSelect } from '../ZoneSelect.tsx';
import { addZone, dropAuto, editUpdate, effective, hasChange, itemName, rowKey, type AutoShopping } from './card.ts';

type Props = {
  proposal: PantryProposal;
  unchecked: ReadonlySet<string>;
  missing: string[];
  auto: AutoShopping[];
  items: readonly PantryItem[];
  lastZones: Record<string, StorageZone>;
  today: string;
  disabled: boolean;
  onChange: (proposal: PantryProposal, unchecked: Set<string>) => void;
};

function Row({ name, summary, tag, checkLabel = 'pantry.voice.row.check', checked, disabled, onCheck, open, onToggle, children }: {
  name: string;
  summary: string;
  tag?: string;
  checkLabel?: string; // 勾選框念給讀螢幕的話
  checked: boolean;
  disabled: boolean;
  onCheck: () => void;
  open?: boolean;
  onToggle?: () => void; // 沒有就不能點開改
  children?: ReactNode;
}) {
  const intl = useIntl();
  const text = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={`min-w-0 truncate text-body font-bold ${checked ? 'text-ink' : 'text-ink-muted line-through'}`}>{name}</span>
        {tag && <span className="shrink-0 rounded-tag bg-line-soft px-1.5 py-0.5 text-tab text-ink-muted">{tag}</span>}
      </span>
      {summary && <span className="text-small text-ink-muted">{summary}</span>}
    </>
  );
  const cls = 'flex min-h-12 min-w-0 flex-1 flex-col items-start justify-center py-1 text-left';
  return (
    <li className="border-t border-line-soft first:border-t-0">
      <div className="flex items-center">
        <label className="flex size-11 shrink-0 items-center justify-center">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={onCheck}
            aria-label={intl.formatMessage({ id: checkLabel }, { name })}
            className="size-5 accent-bulb"
          />
        </label>
        {onToggle ? (
          <button type="button" aria-expanded={open} disabled={disabled} onClick={onToggle} className={`${cls} border-0 bg-transparent p-0 font-[inherit] text-ink`}>
            {text}
          </button>
        ) : (
          <div className={cls}>{text}</div>
        )}
        {onToggle && <span aria-hidden="true" className={`px-1 text-ink-muted ${open ? 'rotate-180' : ''}`}>▾</span>}
      </div>
      {open && <div className="flex flex-col gap-3 pb-3 pl-1">{children}</div>}
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="m-0 pt-2 text-small font-normal text-ink-muted">{title}</h4>
      <ul className="m-0 list-none p-0">{children}</ul>
    </div>
  );
}

export function ProposalCard({ proposal, unchecked, missing, auto, items, lastZones, today, disabled, onChange }: Props) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const [open, setOpen] = useState<string | null>(null);
  const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(t('pantry.summary.separator'));
  const until = (date: string) => t(date < today ? 'pantry.expiry.untilPast' : 'pantry.summary.until', { date: shortDate(date, today) });
  const toggleOpen = (key: string) => () => setOpen((o) => (o === key ? null : key));
  const check = (key: string) => () => {
    const next = new Set(unchecked);
    if (!next.delete(key)) next.add(key);
    onChange(proposal, next);
  };
  const set = (patch: Partial<PantryProposal>) => onChange({ ...proposal, ...patch }, new Set(unchecked));
  const rowProps = (key: string) => ({ checked: !unchecked.has(key), disabled, onCheck: check(key) });
  const nameOf = (id: string) => {
    const item = items.find((i) => i.id === id);
    return item ? displayName(item) : '';
  };

  return (
    <section aria-label={t('pantry.voice.card.title')} className="flex-none rounded-card border border-line bg-surface py-2 pr-2 pl-1">
      <h3 className="m-0 px-2 font-round text-card-title">{t('pantry.voice.card.title')}</h3>
      <div className="pl-1">
        {proposal.add.length > 0 && (
          <Group title={t('pantry.voice.group.add')}>
            {proposal.add.map((a) => {
              const key = rowKey.add(a);
              const zone = addZone(a, lastZones);
              const edit = (patch: Partial<typeof a>) => set({ add: proposal.add.map((x) => (x === a ? { ...a, ...patch } : x)) });
              return (
                <Row
                  key={key}
                  {...rowProps(key)}
                  name={itemName(a)}
                  summary={join([
                    t(`pantry.zone.${zone}.short`),
                    a.expires_at && until(a.expires_at),
                    a.want_to_use_soon && t('pantry.useSoon'),
                    a.running_low && t('pantry.runningLow'),
                  ])}
                  open={open === key}
                  onToggle={toggleOpen(key)}
                >
                  <ZoneSelect value={zone} onChange={(z) => edit({ zone: z as StorageZone })} />
                  <ItemOptions
                    zone={zone}
                    soon={a.want_to_use_soon}
                    onSoon={(want_to_use_soon) => edit({ want_to_use_soon })}
                    runningLow={a.running_low}
                    onRunningLow={(running_low) => edit({ running_low })}
                    expiresAt={a.expires_at}
                    today={today}
                    onExpiresAt={(expires_at) => edit({ expires_at })}
                  />
                </Row>
              );
            })}
          </Group>
        )}
        {proposal.update.length > 0 && (
          <Group title={t('pantry.voice.group.update')}>
            {proposal.update.map((u) => {
              const item = items.find((i) => i.id === u.id);
              if (!item) return null;
              const key = rowKey.update(u);
              const now = effective(item, u);
              const edit = (patch: Parameters<typeof editUpdate>[2]) =>
                set({ update: proposal.update.map((x) => (x === u ? editUpdate(item, u, patch) : x)) });
              const summary = join([
                u.restock && t('pantry.voice.change.restocked'),
                u.zone && t('pantry.voice.change.zone', { zone: t(`pantry.zone.${u.zone}.short`) }),
                u.expires_at !== undefined && (u.expires_at ? until(u.expires_at) : t('pantry.expiry.clear')),
                u.want_to_use_soon !== undefined && t(u.want_to_use_soon ? 'pantry.useSoon' : 'pantry.voice.change.notUseSoon'),
                u.running_low === true && t('pantry.runningLow'),
                u.running_low === false && !u.restock && t('pantry.voice.change.notRunningLow'),
              ]);
              return (
                <Row
                  key={key}
                  {...rowProps(key)}
                  name={displayName(item)}
                  summary={hasChange(u) ? summary : t('pantry.voice.change.none')}
                  open={open === key}
                  onToggle={toggleOpen(key)}
                >
                  <ZoneSelect value={now.zone} onChange={(z) => edit({ zone: z as StorageZone })} />
                  <ItemOptions
                    zone={now.zone}
                    soon={now.want_to_use_soon}
                    onSoon={(want_to_use_soon) => edit({ want_to_use_soon })}
                    runningLow={now.running_low}
                    onRunningLow={(running_low) => edit({ running_low })}
                    expiresAt={now.expires_at}
                    today={today}
                    onExpiresAt={(expires_at) => edit({ expires_at })}
                  />
                </Row>
              );
            })}
          </Group>
        )}
        {proposal.remove.length > 0 && (
          <Group title={t('pantry.voice.group.remove')}>
            {proposal.remove.map((r) => (
              <Row key={rowKey.remove(r)} {...rowProps(rowKey.remove(r))} name={nameOf(r.id)} summary="" />
            ))}
          </Group>
        )}
        {proposal.shopping.length + auto.length > 0 && (
          <Group title={t('pantry.voice.group.shopping')}>
            {proposal.shopping.map((s) => {
              const key = rowKey.shopping(s);
              return (
                <Row key={key} {...rowProps(key)} name={itemName(s)} summary={s.note ?? ''} open={open === key} onToggle={toggleOpen(key)}>
                  <label className="flex flex-col gap-1 pr-1 text-caption font-bold">
                    {t('shopping.note.label')}
                    <input
                      type="text"
                      value={s.note ?? ''}
                      maxLength={PANTRY_NOTE_MAX}
                      enterKeyHint="done"
                      placeholder={t('shopping.note.placeholder')}
                      onChange={(e) => set({ shopping: proposal.shopping.map((x) => (x === s ? { ...s, note: e.target.value || null } : x)) })}
                      className="h-11 rounded-card border border-line bg-surface px-3 text-body font-normal text-ink"
                    />
                  </label>
                </Row>
              );
            })}
            {auto.map((a) => (
              <Row
                key={`auto:${a.key}`}
                name={a.name}
                summary=""
                tag={t('pantry.voice.auto')}
                checkLabel="pantry.voice.row.checkAuto"
                checked
                disabled={disabled}
                onCheck={() => {
                  const next = dropAuto(proposal, unchecked, a.key);
                  onChange(next.proposal, next.unchecked);
                }}
              />
            ))}
          </Group>
        )}
        {missing.map((name) => (
          <p key={name} className="m-0 px-1 pt-2 text-caption text-ink-muted">
            {t('pantry.voice.missing', { name })}
          </p>
        ))}
      </div>
    </section>
  );
}
