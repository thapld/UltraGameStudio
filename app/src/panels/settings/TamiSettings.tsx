import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { t, tArgs, type Locale } from '@/lib/i18n';
import { DEFAULT_TAMI_BASE_URL, type TamiGame } from '@/lib/tamiClient';
import {
  loadTamiSettings,
  saveTamiSettings,
  tamiSettingsReady,
  testTamiConnection,
  type TamiSettings as TamiSettingsValue,
} from '@/lib/tamiSettings';
import { SettingRow, SwitchControl, TextField } from '@/panels/settings/controls';

export default function TamiSettings({ locale }: { locale: Locale }) {
  const [settings, setSettings] = useState<TamiSettingsValue>(() =>
    loadTamiSettings(),
  );
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(
    () => loadTamiSettings().baseUrl !== DEFAULT_TAMI_BASE_URL,
  );
  const [testing, setTesting] = useState(false);
  const [testState, setTestState] = useState<{
    ok: boolean | null;
    message: string | null;
    games: TamiGame[];
  }>({ ok: null, message: null, games: [] });

  const update = (patch: Partial<TamiSettingsValue>) => {
    const ok = saveTamiSettings(patch);
    if (ok) {
      setSettings(loadTamiSettings());
    }
  };

  const ready = tamiSettingsReady(settings);

  const runTest = async () => {
    if (testing) return;
    if (!settings.apiKey.trim()) {
      setTestState({
        ok: false,
        message: t(locale, 'settings.tami.noApiKey'),
        games: [],
      });
      return;
    }
    setTesting(true);
    setTestState({ ok: null, message: null, games: [] });
    const result = await testTamiConnection({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
    });
    setTesting(false);
    if (result.ok) {
      setTestState({
        ok: true,
        message: tArgs(locale, 'settings.tami.testSuccess', {
          count: result.gameCount ?? 0,
        }),
        games: result.games ?? [],
      });
    } else {
      setTestState({
        ok: false,
        message: result.error
          ? `${t(locale, 'settings.tami.testFailed')}: ${result.error}`
          : t(locale, 'settings.tami.testFailed'),
        games: [],
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold text-fg">
            {t(locale, 'settings.tami.title')}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-fg-faint">
            {t(locale, 'settings.tami.description')}
          </p>
        </div>
        <span
          className={cn(
            'rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
            ready
              ? 'border-status-success/30 bg-status-success/10 text-status-success'
              : 'border-border bg-panel text-fg-faint',
          )}
        >
          {ready
            ? t(locale, 'settings.tami.ready')
            : t(locale, 'settings.tami.needsKey')}
        </span>
      </div>

      <SettingRow
        title={t(locale, 'settings.tami.enabled')}
        description={t(locale, 'settings.tami.enabledDesc')}
      >
        <SwitchControl
          checked={settings.enabled}
          onChange={(enabled) => update({ enabled })}
        />
      </SettingRow>

      <section className="space-y-4 rounded-lg border border-border bg-bg-alt p-4">
        <label className="block space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-fg-dim">
              {t(locale, 'settings.tami.apiKey')}
            </span>
            <span className="font-mono text-[10px] text-fg-faint">
              {settings.baseUrl}
            </span>
          </div>
          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={settings.apiKey}
              onChange={(event) => update({ apiKey: event.target.value })}
              placeholder="tami_sk_..."
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-md border border-border bg-panel px-2.5 py-1.5 pr-16 font-mono text-sm text-fg outline-none transition-colors focus:border-accent"
            />
            <div className="absolute inset-y-0 right-1 flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                title={t(
                  locale,
                  showKey ? 'settings.models.hideKey' : 'settings.models.showKey',
                )}
                className="flex h-6 w-6 items-center justify-center rounded text-fg-faint transition-colors hover:text-fg"
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              {settings.apiKey && (
                <button
                  type="button"
                  onClick={() => update({ apiKey: '' })}
                  title={t(locale, 'settings.models.clear')}
                  className="flex h-6 w-6 items-center justify-center rounded text-fg-faint transition-colors hover:text-status-error"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-fg-faint">
            {t(locale, 'settings.tami.apiKeyHint')}
          </p>
        </label>

        <TextField
          label={t(locale, 'settings.tami.defaultGame')}
          value={settings.defaultGameSlug}
          onChange={(defaultGameSlug) => update({ defaultGameSlug })}
          placeholder={t(locale, 'settings.tami.defaultGamePlaceholder')}
          mono
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs text-fg-faint transition-colors hover:text-fg"
          >
            {showAdvanced ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
            {t(
              locale,
              showAdvanced
                ? 'settings.tami.advancedHide'
                : 'settings.tami.advancedToggle',
            )}
          </button>

          <button
            type="button"
            onClick={() => void runTest()}
            disabled={testing || !settings.apiKey.trim()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-panel px-3 text-xs font-medium text-fg transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {testing
              ? t(locale, 'settings.tami.testing')
              : t(locale, 'settings.tami.testConnection')}
          </button>
        </div>

        {showAdvanced && (
          <div className="space-y-2 border-t border-border-soft pt-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextField
                  label={t(locale, 'settings.tami.baseUrl')}
                  value={settings.baseUrl}
                  onChange={(baseUrl) => update({ baseUrl })}
                  placeholder={DEFAULT_TAMI_BASE_URL}
                  mono
                />
              </div>
              <button
                type="button"
                onClick={() => update({ baseUrl: DEFAULT_TAMI_BASE_URL })}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-border bg-panel px-2.5 text-xs text-fg-dim transition-colors hover:border-accent hover:text-fg"
              >
                <RotateCcw size={12} />
                {t(locale, 'settings.tami.resetBaseUrl')}
              </button>
            </div>
          </div>
        )}

        {testState.message && (
          <div
            role="status"
            className={cn(
              'rounded-md border px-3 py-2 text-xs',
              testState.ok
                ? 'border-status-success/30 bg-status-success/10 text-status-success'
                : 'border-status-error/30 bg-status-error/10 text-status-error',
            )}
          >
            <p>{testState.message}</p>
            {testState.games.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-dim">
                <span>{t(locale, 'settings.tami.gamesLoaded')}</span>
                {testState.games.map((game) => (
                  <button
                    key={game.slug}
                    type="button"
                    onClick={() => update({ defaultGameSlug: game.slug })}
                    className={cn(
                      'rounded border px-2 py-0.5 font-mono transition-colors',
                      settings.defaultGameSlug === game.slug
                        ? 'border-accent bg-accent/15 text-fg'
                        : 'border-border bg-panel text-fg-dim hover:border-accent',
                    )}
                  >
                    {game.slug}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <p className="rounded-md border border-border-soft bg-panel/60 px-3 py-2 text-[11px] leading-relaxed text-fg-faint">
        {t(locale, 'settings.tami.securityNote')}
      </p>
    </div>
  );
}
