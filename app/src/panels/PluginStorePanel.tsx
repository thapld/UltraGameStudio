import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  Check,
  DownloadCloud,
  ExternalLink,
  RefreshCw,
  Search,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import {
  isTauri,
  installSkillFromText,
  installSkillFromUrl,
  installSkillFromZipUrl,
  openExternal,
  refreshSlashCatalog,
  skillInstallTargets,
  type SkillInstallTarget,
} from '@/lib/tauri';
import {
  buildSkillInstallTextFromMarkdown,
  filterPluginStoreItems,
  loadPluginStoreCatalog,
  localizedPluginStoreItem,
  pluginStoreSourceDisplayName,
  pluginStoreSources,
  slugFromName,
  type PluginStoreItem,
  type PluginStoreKind,
  type PluginStoreLoadResult,
} from '@/lib/pluginStore';
import {
  cachedPluginDescriptionTranslation,
  shouldTranslatePluginDescription,
  translatePluginDescriptionCached,
} from '@/lib/pluginStoreTranslation';
import {
  loadTranslationSettings,
  subscribeTranslationSettings,
  translationSettingsCacheKey,
  type TranslationSettings,
} from '@/lib/translationSettings';
import { t, type Locale } from '@/lib/i18n';

const INNER_TABLIST_CLASS =
  'flex w-full min-w-0 flex-wrap gap-1 rounded-lg border border-border-soft bg-bg p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';
const INNER_TAB_CLASS =
  'min-h-11 min-w-[7rem] flex-1 basis-[8.5rem] rounded-md border px-5 py-2.5 text-sm font-semibold outline-none transition-[background-color,border-color,color,box-shadow] focus-visible:ring-1 focus-visible:ring-accent';

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function useTranslationSettingsState(): TranslationSettings {
  const [settings, setSettings] = useState<TranslationSettings>(() =>
    loadTranslationSettings(),
  );
  useEffect(() => subscribeTranslationSettings(setSettings), []);
  return settings;
}

const PLUGIN_STORE_KIND_FILTERS: Array<{
  id: PluginStoreKind | 'all';
  label: string;
  zhLabel: string;
}> = [
  { id: 'all', label: 'All', zhLabel: '全部' },
  { id: 'skill', label: 'Skills', zhLabel: 'Skills' },
  { id: 'plugin', label: 'Plugins', zhLabel: '插件' },
  { id: 'index', label: 'Indexes', zhLabel: '索引' },
];

function pluginStoreKindLabel(kind: PluginStoreKind, isZh: boolean): string {
  switch (kind) {
    case 'skill':
      return 'Skill';
    case 'plugin':
      return isZh ? '插件' : 'Plugin';
    case 'index':
      return isZh ? '索引' : 'Index';
  }
}

function pluginStoreTrustLabel(item: PluginStoreItem, isZh: boolean): string {
  switch (item.trust) {
    case 'official':
      return isZh ? '官方' : 'Official';
    case 'curated':
      return isZh ? '精选' : 'Curated';
    case 'registry':
      return 'Registry';
    case 'community':
      return isZh ? '社区' : 'Community';
  }
}

function pluginStoreActionLabel(item: PluginStoreItem, isZh: boolean): string {
  if (
    item.installKind === 'skill' ||
    item.installKind === 'skillText' ||
    item.installKind === 'skillZip'
  ) {
    return isZh ? '安装' : 'Install';
  }
  if (item.installKind === 'pluginManifest') return isZh ? '复制清单' : 'Copy manifest';
  if (item.installKind === 'external') return isZh ? '复制地址' : 'Copy URL';
  return isZh ? '打开来源' : 'Open source';
}

export interface PluginStorePanelProps {
  locale: Locale;
  title?: string;
  description?: string;
  defaultKind?: PluginStoreKind | 'all';
  defaultSourceId?: string;
  /** Notified after a skill is installed so callers can refresh local views. */
  onSkillInstalled?: () => void;
  /**
   * Active workspace path. When provided, project-scoped skill install targets
   * (.codex/.agents/.claude under the project) are offered alongside global ones.
   */
  projectRoot?: string | null;
}

export function PluginStorePanel({
  locale,
  title,
  description,
  defaultKind = 'all',
  defaultSourceId = 'all',
  onSkillInstalled,
  projectRoot,
}: PluginStorePanelProps) {
  const isZh = locale === 'zh-CN';
  const translationSettings = useTranslationSettingsState();
  const translationKey = translationSettingsCacheKey(translationSettings);
  const [catalog, setCatalog] = useState<PluginStoreLoadResult>(() => ({
    loadedAtMs: 0,
    items: [],
    errors: [],
  }));
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<PluginStoreKind | 'all'>(defaultKind);
  const [sourceId, setSourceId] = useState(defaultSourceId);
  const [targets, setTargets] = useState<SkillInstallTarget[]>([]);
  const [targetId, setTargetId] = useState('');
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(
    null,
  );

  const loadCatalog = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setStatus(null);
    try {
      const next = await loadPluginStoreCatalog(signal);
      if (signal?.aborted) return;
      setCatalog(next);
    } catch (err) {
      if (signal?.aborted) return;
      setStatus({
        tone: 'err',
        msg: isZh
          ? `在线仓库加载失败: ${describeError(err)}`
          : `Failed to load online registry: ${describeError(err)}`,
      });
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [isZh]);

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [loadCatalog]);

  const loadTargets = useCallback(async () => {
    const next = await skillInstallTargets(projectRoot);
    setTargets(next);
    setTargetId((current) => {
      if (current && next.some((target) => target.id === current)) return current;
      return next.find((target) => target.isDefault)?.id ?? next[0]?.id ?? '';
    });
  }, [projectRoot]);

  useEffect(() => {
    void loadTargets();
  }, [loadTargets]);
  const localizedItems = useMemo(
    () => catalog.items.map((item) => localizedPluginStoreItem(item, locale)),
    [catalog.items, locale],
  );
  const sourceOptions = useMemo(
    () => pluginStoreSources(localizedItems),
    [localizedItems],
  );
  const filtered = useMemo(
    () => filterPluginStoreItems(localizedItems, query, kind, sourceId),
    [kind, localizedItems, query, sourceId],
  );
  const kindCounts = useMemo(() => {
    const counts = new Map<PluginStoreKind | 'all', number>([
      ['all', localizedItems.length],
    ]);
    for (const item of localizedItems) {
      counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
    }
    return counts;
  }, [localizedItems]);

  const selectedTargetId =
    targetId || targets.find((target) => target.isDefault)?.id || targets[0]?.id || '';

  const copyText = async (item: PluginStoreItem, text: string, msg: string) => {
    await navigator.clipboard?.writeText(text);
    setCopiedId(item.id);
    setStatus({ tone: 'ok', msg });
    window.setTimeout(() => {
      setCopiedId((current) => (current === item.id ? null : current));
    }, 1500);
  };

  const handleInstall = useCallback(
    async (item: PluginStoreItem, overwrite: boolean) => {
      if (!item.installUrl) return;
      if (!selectedTargetId) {
        setStatus({ tone: 'err', msg: isZh ? '未找到可用安装目标。' : 'No available install target found.' });
        return;
      }
      setInstallingId(item.id);
      setStatus(null);
      try {
        const installParams = {
          name: item.title,
          slug: item.name || slugFromName(item.title),
          targetId: selectedTargetId,
          overwrite,
          sourceUrl: item.sourceUrl ?? null,
          projectRoot,
        };
        const installed =
          item.installKind === 'skillZip'
            ? await installSkillFromZipUrl({
                ...installParams,
                url: item.installUrl,
              })
            : item.installKind === 'skillText'
              ? await installSkillFromText({
                  ...installParams,
                  text: await fetch(item.installUrl, { cache: 'no-store' }).then((response) => {
                    if (!response.ok) {
                      throw new Error(`${response.status} ${response.statusText}`);
                    }
                    return response.text();
                  }),
                })
              : item.installTransform === 'wrapMarkdownAsSkill'
              ? await installSkillFromText({
                  ...installParams,
                  text: buildSkillInstallTextFromMarkdown(
                    item,
                    await fetch(item.installUrl, { cache: 'no-store' }).then((response) => {
                      if (!response.ok) {
                        throw new Error(`${response.status} ${response.statusText}`);
                      }
                      return response.text();
                    }),
                  ),
                })
              : await installSkillFromUrl({
                  ...installParams,
                  url: item.installUrl,
                });
        await refreshSlashCatalog();
        await loadTargets();
        onSkillInstalled?.();
        setStatus({
          tone: 'ok',
          msg: installed.overwritten
            ? (isZh ? `已覆盖安装 ${installed.name}。` : `Overwrote and installed ${installed.name}.`)
            : (isZh ? `已安装 ${installed.name}。` : `Installed ${installed.name}.`),
        });
      } catch (err) {
        const msg = describeError(err);
        if (!overwrite && (msg.includes('已存在') || /already exists/i.test(msg))) {
          setInstallingId(null);
          if (
            window.confirm(
              isZh
                ? `目标 skill 已存在，覆盖安装「${item.title}」？`
                : `Target skill already exists. Overwrite "${item.title}"?`,
            )
          ) {
            await handleInstall(item, true);
          }
          return;
        }
        setStatus({ tone: 'err', msg: isZh ? `安装失败: ${msg}` : `Install failed: ${msg}` });
      } finally {
        setInstallingId((current) => (current === item.id ? null : current));
      }
    },
    [isZh, loadTargets, onSkillInstalled, projectRoot, selectedTargetId],
  );

  const handleAction = async (item: PluginStoreItem) => {
    if (
      (item.installKind === 'skill' ||
        item.installKind === 'skillText' ||
        item.installKind === 'skillZip') &&
      item.installUrl
    ) {
      await handleInstall(item, false);
      return;
    }
    if (item.installKind === 'none') {
      if (item.sourceUrl) void openExternal(item.sourceUrl);
      return;
    }
    const text = item.installUrl || item.sourceUrl;
    if (text) {
      await copyText(item, text, isZh ? '已复制安装地址。' : 'Install URL copied.');
      return;
    }
    if (item.sourceUrl) void openExternal(item.sourceUrl);
  };

  const handleRefreshLocal = async () => {
    setStatus(null);
    try {
      await refreshSlashCatalog();
      await loadTargets();
      onSkillInstalled?.();
      setStatus({ tone: 'ok', msg: isZh ? '本地命令/技能目录已刷新。' : 'Local commands/skills catalog refreshed.' });
    } catch (err) {
      setStatus({ tone: 'err', msg: isZh ? `刷新失败: ${describeError(err)}` : `Refresh failed: ${describeError(err)}` });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-fg">
            {title ?? t(locale, 'settings.pluginStoreTitle')}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-fg-faint">
            {description ?? t(locale, 'settings.pluginStoreDescription')}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <button
            type="button"
            onClick={() => void loadCatalog()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2.5 py-1 text-xs text-fg-dim transition-colors hover:border-accent hover:text-fg disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw size={13} strokeWidth={2.2} className={loading ? 'animate-spin' : ''} />
            {isZh ? '刷新在线仓库' : 'Refresh registry'}
          </button>
          <button
            type="button"
            onClick={() => void handleRefreshLocal()}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2.5 py-1 text-xs text-fg-dim transition-colors hover:border-accent hover:text-fg"
          >
            <RefreshCw size={13} strokeWidth={2.2} />
            {isZh ? '刷新本地目录' : 'Refresh local'}
          </button>
        </div>
      </div>

      {status && (
        <p
          className={cn(
            'text-[11px] leading-relaxed',
            status.tone === 'ok' ? 'text-status-success' : 'text-status-error',
          )}
        >
          {status.msg}
        </p>
      )}

      <div className="grid gap-3 rounded-lg border border-border-soft bg-bg-alt p-3 lg:grid-cols-[minmax(14rem,1fr)_12rem_15rem]">
        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-faint"
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={isZh ? '搜索 skill、插件、来源…' : 'Search skills, plugins, sources…'}
            className="w-full rounded-lg border border-border bg-bg py-2 pl-9 pr-3 text-sm text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
          />
        </div>

        <select
          value={sourceId}
          onChange={(event) => setSourceId(event.target.value)}
          className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg outline-none focus:border-accent"
        >
          <option value="all">{isZh ? '全部来源' : 'All sources'}</option>
          {sourceOptions.map((source) => (
            <option key={source.id} value={source.id}>
              {source.name} ({source.count})
            </option>
          ))}
        </select>

        <select
          value={selectedTargetId}
          onChange={(event) => setTargetId(event.target.value)}
          disabled={targets.length === 0}
          className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg outline-none focus:border-accent disabled:opacity-60"
        >
          {targets.length === 0 ? (
            <option value="">{isZh ? '桌面版可安装' : 'Desktop install only'}</option>
          ) : (
            targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.scope === 'project' ? (isZh ? '项目' : 'Project') : (isZh ? '全局' : 'Global')} · {target.label} ({target.skillCount})
              </option>
            ))
          )}
        </select>
      </div>

      <div className={INNER_TABLIST_CLASS}>
        {PLUGIN_STORE_KIND_FILTERS.map((item) => {
          const active = kind === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setKind(item.id)}
              className={cn(
                INNER_TAB_CLASS,
                active
                  ? 'border-accent bg-accent/15 text-fg shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_32%,transparent)]'
                  : 'border-transparent text-fg-dim hover:bg-panel hover:text-fg',
              )}
            >
              {isZh ? item.zhLabel : item.label}
              <span className="ml-1 text-[11px] font-normal text-fg-faint">
                {kindCounts.get(item.id) ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {catalog.errors.length > 0 && (
        <div className="rounded-lg border border-status-warning/30 bg-status-warning/10 px-3 py-2 text-[11px] leading-relaxed text-status-warning">
          {isZh ? '部分来源加载失败：' : 'Some sources failed to load: '}
          {catalog.errors
            .map(
              (error) =>
                `${pluginStoreSourceDisplayName(error.sourceName, locale)}: ${error.message}`,
            )
            .join(isZh ? '；' : '; ')}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 text-[11px] text-fg-faint">
        <span>
          {isZh
            ? `共 ${catalog.items.length} 项，当前显示 ${filtered.length} 项`
            : `${filtered.length} of ${catalog.items.length} items shown`}
        </span>
        {catalog.loadedAtMs > 0 && (
          <span>{new Date(catalog.loadedAtMs).toLocaleString(locale)}</span>
        )}
      </div>

      {loading && catalog.items.length === 0 ? (
        <p className="rounded-lg border border-border bg-bg-alt px-4 py-8 text-center text-xs text-fg-faint">
          {isZh ? '正在加载在线仓库…' : 'Loading online registry…'}
        </p>
      ) : filtered.length === 0 ? (
        <p className="rounded-lg border border-border bg-bg-alt px-4 py-8 text-center text-xs text-fg-faint">
          {isZh ? '没有匹配的条目。' : 'No matching items.'}
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {filtered.map((item) => (
            <PluginStoreItemCard
              key={item.id}
              item={item}
              locale={locale}
              translationKey={translationKey}
              desktop={isTauri()}
              installing={installingId === item.id}
              copied={copiedId === item.id}
              onAction={() => void handleAction(item)}
              onOpen={() => item.sourceUrl && void openExternal(item.sourceUrl)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PluginStoreItemCard({
  item,
  locale,
  translationKey,
  desktop,
  installing,
  copied,
  onAction,
  onOpen,
}: {
  item: PluginStoreItem;
  locale: Locale;
  translationKey: string;
  desktop: boolean;
  installing: boolean;
  copied: boolean;
  onAction: () => void;
  onOpen: () => void;
}) {
  const isZh = locale === 'zh-CN';
  const isInstallableSkill =
    item.installKind === 'skill' ||
    item.installKind === 'skillText' ||
    item.installKind === 'skillZip';
  const canInstallSkill = isInstallableSkill && desktop;
  const primaryDisabled = isInstallableSkill && !canInstallSkill;
  const actionLabel = primaryDisabled ? (isZh ? '桌面版安装' : 'Desktop only') : pluginStoreActionLabel(item, isZh);
  const { descriptionRef, description } = useVisiblePluginDescription(
    item,
    locale,
    translationKey,
  );

  return (
    <div className="flex min-h-[13rem] flex-col rounded-lg border border-border bg-bg-alt px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
          {pluginStoreKindLabel(item.kind, isZh)}
        </span>
        <span className="rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-fg-faint">
          {pluginStoreTrustLabel(item, isZh)}
        </span>
        {item.category && (
          <span className="rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-fg-faint">
            {item.category}
          </span>
        )}
      </div>

      <div className="mt-3 min-w-0 flex-1">
        <h4 className="truncate text-sm font-semibold text-fg">{item.title}</h4>
        <p
          ref={descriptionRef}
          className="mt-1 line-clamp-3 text-xs leading-relaxed text-fg-dim"
        >
          {description}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-fg-faint">
          <span>{item.sourceName}</span>
          {item.author && <span>{item.author}</span>}
          {item.version && <span>v{item.version}</span>}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onAction}
          disabled={installing || primaryDisabled}
          className="inline-flex items-center gap-1.5 rounded border border-accent bg-accent/15 px-2.5 py-1 text-xs font-medium text-fg transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:border-border disabled:bg-panel disabled:text-fg-faint"
        >
          {copied ? <Check size={13} /> : <DownloadCloud size={13} />}
          {installing ? (isZh ? '安装中…' : 'Installing…') : copied ? (isZh ? '已复制' : 'Copied') : actionLabel}
        </button>
        {item.sourceUrl && (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-panel px-2.5 py-1 text-xs text-fg-dim transition-colors hover:border-accent hover:text-fg"
          >
            <ExternalLink size={13} />
            {isZh ? '来源' : 'Source'}
          </button>
        )}
      </div>
    </div>
  );
}

function useVisiblePluginDescription(
  item: PluginStoreItem,
  locale: Locale,
  translationKey: string,
): {
  descriptionRef: RefObject<HTMLParagraphElement>;
  description: string;
} {
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const shouldTranslate = shouldTranslatePluginDescription(item.description, locale);
  const [visible, setVisible] = useState(false);
  const [description, setDescription] = useState(() => {
    if (!shouldTranslate) return item.description;
    return (
      cachedPluginDescriptionTranslation(item.id, item.description, locale) ??
      item.description
    );
  });

  useEffect(() => {
    if (!shouldTranslate) {
      setDescription(item.description);
      return;
    }
    setDescription(
      cachedPluginDescriptionTranslation(item.id, item.description, locale) ??
        item.description,
    );
  }, [item.description, item.id, locale, shouldTranslate, translationKey]);

  useEffect(() => {
    if (!shouldTranslate) return;
    if (visible) return;

    const node = descriptionRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisible(true);
        observer.disconnect();
      },
      { rootMargin: '120px 0px', threshold: 0.01 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [item.description, item.id, locale, shouldTranslate, translationKey, visible]);

  useEffect(() => {
    if (!shouldTranslate || !visible) return;
    let active = true;

    void translatePluginDescriptionCached(item.id, item.description, locale).then(
      (translated) => {
        if (active) setDescription(translated);
      },
    );

    return () => {
      active = false;
    };
  }, [item.description, item.id, locale, shouldTranslate, translationKey, visible]);

  return { descriptionRef, description };
}

export default PluginStorePanel;
