import { fileExists, tauriAvailable } from './tauri';

const TAMI_INTENT_PATTERNS: readonly RegExp[] = [
  /\btami\b/i,
  /tami\.demover\.site/i,
  /\breskin\b|\bre-skin\b/i,
  /\bart[\s_-]*set\b/i,
  /\bitem[\s_-]*art\b/i,
  /\b(?:banner_home|maintenance_art)\b/i,
  /(?:đổi|thay)\s*skin/iu,
  /(?:vẽ|tạo|chỉnh|đồng\s*bộ)\s*lại\s*(?:art|asset|icon|splash|banner|sprite|giao\s*diện\s*game)/iu,
  /(?:kéo|pull|up|upload|publish)\s+(?:art|draft)\s*(?:tami|set)?/iu,
  /(?:tạo|clone)\s*draft\s*(?:art\s*)?set/iu,
];

export function isTamiReskinIntent(prompt: string): boolean {
  const normalized = prompt.trim();
  if (!normalized) return false;
  return TAMI_INTENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

export async function hasTamiReskinManifest(
  workspacePath?: string | null,
  fileExistsFn?: (path: string, cwd?: string) => Promise<boolean>,
): Promise<boolean> {
  const root = workspacePath?.trim();
  if (!root) return false;
  const checkFn =
    fileExistsFn ?? (tauriAvailable() ? fileExists : undefined);
  if (!checkFn) return false;
  const sep = root.includes('\\') ? '\\' : '/';
  const cleanRoot = root.replace(/[\\/]+$/, '');
  const manifestPath = `${cleanRoot}${sep}.tami-reskin${sep}manifest.json`;
  try {
    return await checkFn(manifestPath, cleanRoot);
  } catch {
    return false;
  }
}

export function buildTamiSkillInstruction(compact = false): string {
  if (compact) {
    return (
      '\n\n[Tami Reskin Skill] ' +
      'Run `node "$UGS_TOOLS_CLI" tami games|sets|pull|pilot|batch|publish|preview|item-upload --json`. ' +
      'Rules: default https://tami.demover.site, NO X-Tenant, NO Authorization on /a/* or CDN, ' +
      'filter empty slots via slot.key (present===true && bytes>0 && previewUrl), ' +
      'reskin with images[] + WxH lock + removeBackground=false, Cost Guard confirmation before batch, ' +
      'publish via CoW clone Draft only (NEVER auto-activate), backup >0 bytes before item_art upload.'
    );
  }
  return [
    '',
    '',
    '【Tami Reskin Studio（自动加载技能）】',
    '用户当前请求涉及 Tami Art CMS 美术 Reskin 流程。请按 6 步端到端执行（无需用户手动选技能），优先调用：`node "$UGS_TOOLS_CLI" tami <action> --json`（环境变量 `TAMI_API_KEY`、`TAMI_BASE_URL`、`FLOW_ROUTER_API_KEY`、`FLOW_ROUTER_BASE_URL` 已安全注入，严禁在输出/日志打印密钥）：',
    '1. `pull <gameSlug>`：使用 `slot.key` 过滤空槽位（仅保留 `present === true && bytes > 0 && previewUrl`），无 Authorization 拉取 `/a/*`/CDN 原图并写入 `.tami-reskin/manifest.json`（保留 `compareBeforePath` 供 Before/After & Onion-Skin 对比）。',
    '2. `extractStyle`：打包参考图成 `<= 160 KB` JPEG contact sheet 调用 Vision LLM 提取风格基线（总 JSON `<= 700 KB`）。',
    '3. `pilot <gameSlug>`：先用 `flow-router` 试跑 1 个 slot，必传原图 `images[]` 锁定构图与 `W×H`，强制 `removeBackground: false`（严禁自动抠图破坏 Sprite/Atlas）。',
    '4. `batch <gameSlug>`：先展示 Cost Guard 估算（slot 数、`verifyMaxRetries`、max calls、单价/说明），获得用户明确确认后再加 `--yes` 批量重绘并跑 Vision Auto-QA `[before, after]` 自动重试。',
    '5. `publish <gameSlug>`：默认 CoW clone（无 active set 时新建）为新 Draft Art Set 并上传 `/files` 或 `/import-zip`，生成 `/preview` 差异报告；严禁自动 `activate` 上线。',
    '6. `item-upload`：覆盖 `item_art` 前必先 `GET` 原图并校验本地备份 `.tami-reskin/backups/items/<gameSlug>/<itemId>/<slot>-<ts>.<ext>` 大小 `> 0 bytes`；任何请求均禁止发送 `X-Tenant`。',
  ].join('\n');
}

export async function resolveTamiSkillPromptBlock(options: {
  prompt: string;
  workspacePath?: string | null;
  compact?: boolean;
  checkManifest?: boolean;
  fileExistsFn?: (path: string, cwd?: string) => Promise<boolean>;
}): Promise<string> {
  const matchedPrompt = isTamiReskinIntent(options.prompt);
  const shouldCheckManifest = options.checkManifest !== false;
  const matchedManifest =
    !matchedPrompt && shouldCheckManifest
      ? await hasTamiReskinManifest(options.workspacePath, options.fileExistsFn)
      : false;
  if (!matchedPrompt && !matchedManifest) {
    return '';
  }
  return buildTamiSkillInstruction(Boolean(options.compact));
}
