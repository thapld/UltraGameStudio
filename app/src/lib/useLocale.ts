import { loadLocale } from '@/lib/composerStorage';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n';
import { useStore } from '@/store/useStore';

type StoreShape = {
  locale?: unknown;
};

type StoreWithGetState = {
  getState?: () => StoreShape | undefined;
};

function readValidLocale(value: unknown): Locale | undefined {
  return typeof value === 'string' && isLocale(value) ? value : undefined;
}

/**
 * Subscribe reactively to store locale while remaining safe against partial
 * or non-function `useStore` test mocks.
 */
export function useLocale(localeProp?: Locale): Locale {
  const storeHook =
    typeof useStore === 'function'
      ? (useStore as unknown as (selector: (state: StoreShape | undefined) => unknown) => unknown)
      : null;

  let rawStoreLocale: unknown;
  try {
    rawStoreLocale = storeHook ? storeHook((state) => state?.locale) : undefined;
  } catch {
    rawStoreLocale = undefined;
  }

  let rawGetStateLocale: unknown;
  try {
    const storeObj = useStore as unknown as StoreWithGetState | undefined;
    rawGetStateLocale =
      typeof storeObj?.getState === 'function' ? storeObj.getState()?.locale : undefined;
  } catch {
    rawGetStateLocale = undefined;
  }

  const storeLocale = readValidLocale(rawStoreLocale) ?? readValidLocale(rawGetStateLocale);
  const documentLocale =
    typeof document !== 'undefined' && document.documentElement.lang === 'zh-CN'
      ? 'zh-CN'
      : loadLocale();

  return localeProp ?? storeLocale ?? documentLocale ?? DEFAULT_LOCALE;
}
