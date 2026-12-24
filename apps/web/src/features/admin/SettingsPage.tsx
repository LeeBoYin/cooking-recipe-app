// 系統 → 設定：刪除後可以復原的天數、AI 總開關與每月預算、Claude Console 硬上限。人數上限與邀請名額在「朋友」改。
// 用量保護的其他數值不顯示也不能改（02 N）。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, isConsoleHardCap } from '../../data/admin.ts';
import { formatNumber, t } from '../../i18n/index.ts';
import { btnPrimary, Card, ErrorText, field } from './ui.tsx';

// Claude Console 硬上限：只用來和 App 預算對照
function ConsoleCapCard() {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ['admin', 'ai-protection'], queryFn: adminApi.aiProtection });
  const [cap, setCap] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (info.data) setCap(String(info.data.protection.consoleHardCapUsd));
  }, [info.data]);

  const save = useMutation({
    mutationFn: (usd: number) => adminApi.updateConsoleHardCap(usd),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const usd = cap.trim() === '' ? Number.NaN : Number(cap);
    if (isConsoleHardCap(usd) && !save.isPending) save.mutate(usd);
  }

  if (info.isError) return <Card><ErrorText error={info.error} /></Card>;
  return (
    <Card title={t('admin.settings.console.title')}>
      {info.data && (
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-caption font-bold">{t('admin.settings.console.cap')}</span>
            <input type="number" min={0} max={100000} step="any" required value={cap} onChange={(e) => setCap(e.target.value)} className={`${field} w-32`} />
            <span className="text-small text-ink-muted">{t('admin.settings.console.hint')}</span>
          </label>
          <p className={`m-0 text-caption ${info.data.console.budget_within_cap ? 'text-ink-muted' : 'font-bold text-error'}`}>
            {t(info.data.console.budget_within_cap ? 'admin.settings.console.margin' : 'admin.settings.console.marginOver', {
              budget: formatNumber(info.data.console.budget_usd, { style: 'currency', currency: 'USD' }),
              cap: formatNumber(info.data.console.hard_cap_usd, { style: 'currency', currency: 'USD' }),
            })}
          </p>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={save.isPending} className={btnPrimary}>{t('admin.save')}</button>
            {saved && <span role="status" className="text-caption text-ink-muted">{t('admin.settings.saved')}</span>}
            {save.isError && <ErrorText error={save.error} />}
          </div>
        </form>
      )}
    </Card>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ['admin', 'config'], queryFn: adminApi.config });
  const [days, setDays] = useState('');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [budget, setBudget] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (config.data) {
      setDays(String(config.data.soft_delete_retention_days));
      setAiEnabled(config.data.ai_enabled);
      setBudget(String(config.data.ai_monthly_budget_usd));
    }
  }, [config.data]);

  const save = useMutation({
    mutationFn: () => adminApi.updateConfig({ softDeleteRetentionDays: Number(days), aiEnabled, aiMonthlyBudgetUsd: Number(budget) }),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    if (!save.isPending) save.mutate();
  }

  if (config.isError) return <ErrorText error={config.error} />;
  const c = config.data;

  return (
    <div className="flex max-w-[640px] flex-col gap-4">
      <Card title={t('admin.settings.title')}>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-caption font-bold">{t('admin.settings.retention')}</span>
            <input type="number" min={1} max={365} required value={days} onChange={(e) => setDays(e.target.value)} className={`${field} w-32`} />
            <span className="text-small text-ink-muted">{t('admin.settings.retentionHint')}</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
            <span className="text-caption font-bold">{t('admin.settings.ai.enabled')}</span>
          </label>
          <span className="-mt-2 text-small text-ink-muted">{t('admin.settings.ai.enabledHint')}</span>
          <label className="flex flex-col gap-1">
            <span className="text-caption font-bold">{t('admin.settings.ai.budget')}</span>
            <input type="number" min={0} max={10000} step="0.5" required value={budget} onChange={(e) => setBudget(e.target.value)} className={`${field} w-32`} />
            <span className="text-small text-ink-muted">{t('admin.settings.ai.budgetHint')}</span>
          </label>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={save.isPending || !c} className={btnPrimary}>{t('admin.save')}</button>
            {saved && <span role="status" className="text-caption text-ink-muted">{t('admin.settings.saved')}</span>}
            {save.isError && <ErrorText error={save.error} />}
          </div>
        </form>
      </Card>
      <ConsoleCapCard />
    </div>
  );
}
