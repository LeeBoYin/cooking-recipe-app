// 開工的門檻（18 第三節，現算）：一項一條，寫目前與要到多少。
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '../../data/admin.ts';
import { t } from '../../i18n/index.ts';
import { Meter, MeterList } from './charts.tsx';
import { evaluateGates, gateProgress } from './gates.ts';
import { gapText } from './overview.ts';
import { Card, ErrorText } from './ui.tsx';

export function GatesCard() {
  const q = useQuery({ queryKey: ['admin', 'gates'], queryFn: () => adminApi.gates(), retry: false });
  return (
    <Card title={t('admin.gates.title')}>
      <p className="m-0 mb-4 text-small text-ink-muted">{t('admin.gates.hint')}</p>
      {q.isError ? (
        <ErrorText error={q.error} />
      ) : q.isPending ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          {evaluateGates(q.data).map((g) => (
            <div key={g.id}>
              <MeterList title={t(`admin.gates.name.${g.id}`)}>
                {g.items.map((i) => (
                  <Meter
                    key={i.id}
                    label={t(`admin.gates.item.${i.id}`)}
                    value={`${gapText(i, t('admin.recent.gap.or'))}${i.met ? ` ${t('admin.gates.met')}` : ''}`}
                    share={gateProgress(i)}
                  />
                ))}
              </MeterList>
              <p className="m-0 mt-1 text-small text-ink-muted">
                {t(`admin.gates.rule.${g.id}`, { met: g.metCount, total: g.items.length })}
                {g.met && ` ${t('admin.gates.ready')}`}
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
