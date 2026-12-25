import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isModuleLoadError, reportRenderError } from '../data/errors.ts';
import { clearLastScreen } from '../features/shell/lastScreen.ts';
import { reloadWithLatest } from '../pwa/appUpdate.ts';
import { recoverFromLoadFailure } from '../pwa/bootDiagnostics.ts';
import { t } from '../i18n/index.ts';
import { Spinner } from './Spinner.tsx';

// 最外層的錯誤接住：畫面出錯時不留白頁，顯示「出了點問題」與「重新載入」，並把錯誤的種類記下來（不記內容）。
// 放在所有 provider 外面，所以這裡不用任何 context。
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; reloading: boolean }> {
  state = { failed: false, reloading: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    reportRenderError(error);
    // 畫面可能是被手機上存的那一份弄壞的：清掉，重新載入才打得開
    clearLastScreen();
    // 程式檔載入失敗：清快取、自動重新載入一次（同一段時間內只做一次）
    if (isModuleLoadError(error)) recoverFromLoadFailure();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-bg px-8 text-center text-ink">
        <p className="m-0 text-title font-bold">{t('error.boundary.title')}</p>
        <button
          type="button"
          disabled={this.state.reloading}
          aria-busy={this.state.reloading}
          onClick={() => {
            this.setState({ reloading: true });
            void reloadWithLatest();
          }}
          className="h-12 rounded-full border-0 bg-brand px-8 text-body font-bold text-on-brand inline-flex items-center justify-center gap-2"
        >
          {this.state.reloading ? (
            <>
              <Spinner className="size-5 border-2" />
              {t('error.boundary.reloading')}
            </>
          ) : (
            t('error.boundary.reload')
          )}
        </button>
      </div>
    );
  }
}
