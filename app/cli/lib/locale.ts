export type CliLocale = 'en-US' | 'zh-CN';

export function cliLocale(override?: string): CliLocale {
  if (override === 'zh-CN') return 'zh-CN';
  if (override === 'en-US') return 'en-US';
  return process.env.UGS_LOCALE === 'zh-CN' ? 'zh-CN' : 'en-US';
}

export function isCliZh(override?: string): boolean {
  return cliLocale(override) === 'zh-CN';
}

export function cliText(en: string, zh: string, override?: string): string {
  return isCliZh(override) ? zh : en;
}
