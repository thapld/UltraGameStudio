/**
 * CONTRACT: pure node-failure classification + formatting. No host coupling.
 *
 * Moved verbatim from store/useStore.ts. The desktop GUI re-exports these
 * (`describeRunFailure`/`isRetryableFailure`/…) so its existing call sites stay
 * unchanged; the Node CLI consumes them directly.
 */
import type { IRNode } from '../core/ir';
import type { RunFailure, RunFailureCode } from './types';

const RUN_ERROR_PREVIEW_LIMIT = 1200;

function compactRunError(text: string, isZh: boolean): string {
  const trimmed = text.trim();
  if (trimmed.length <= RUN_ERROR_PREVIEW_LIMIT) return trimmed;
  return `${trimmed.slice(0, RUN_ERROR_PREVIEW_LIMIT)}\n${
    isZh ? '...（错误信息已截断）' : '...(error message truncated)'
  }`;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/** Classify an arbitrary thrown error into a {@link RunFailure}. */
export function parseRunFailure(err: unknown, locale?: string): RunFailure {
  const isZh = locale === undefined || locale === 'zh-CN';
  const raw = compactRunError(errorText(err), isZh);

  if (raw === 'NO_BACKEND') {
    return {
      code: 'backend',
      raw,
      message: isZh
        ? '当前不在 Tauri 桌面壳，无法调用本地 CLI。'
        : 'Not running inside the Tauri desktop shell; local CLI cannot be invoked.',
    };
  }

  const timeout =
    /CLI "([^"]+)" 超时[（(](\d+)s[）)]已终止/u.exec(raw) ??
    /CLI "([^"]+)" timed out after (\d+)s(?:\s+and was terminated)?/iu.exec(raw);
  if (timeout) {
    const seconds = Number(timeout[2]);
    return {
      code: 'timeout',
      raw,
      cli: timeout[1],
      timeoutSeconds: seconds,
      message: isZh
        ? `CLI "${timeout[1]}" 超过 ${seconds}s 未完成，已终止。可通过 ULTRAGAMESTUDIO_AI_CLI_TIMEOUT_SECS 调整上限。`
        : `CLI "${timeout[1]}" exceeded ${seconds}s and was terminated. Adjust the limit via ULTRAGAMESTUDIO_AI_CLI_TIMEOUT_SECS.`,
    };
  }

  const idleTimeout =
    /CLI "([^"]+)" 空转超过 (\d+)s 未产生输出，已终止/u.exec(raw) ??
    /CLI "([^"]+)" (?:was )?idle for (?:over )?(\d+)s without (?:producing )?output/iu.exec(
      raw,
    );
  if (idleTimeout) {
    const seconds = Number(idleTimeout[2]);
    return {
      code: 'idle_timeout',
      raw,
      cli: idleTimeout[1],
      idleTimeoutSeconds: seconds,
      message: isZh
        ? `CLI "${idleTimeout[1]}" 超过 ${seconds}s 没有新的输出或结果文件更新，已终止。可通过 ULTRAGAMESTUDIO_AI_CLI_IDLE_TIMEOUT_SECS 调整。`
        : `CLI "${idleTimeout[1]}" produced no new output or file updates for ${seconds}s and was terminated. Adjust via ULTRAGAMESTUDIO_AI_CLI_IDLE_TIMEOUT_SECS.`,
    };
  }

  const startupTimeout =
    /Codex (thread\/start|turn\/start) 响应超时[（(](\d+)s[）)]/u.exec(raw) ??
    /Codex (thread\/start|turn\/start) (?:response )?timed out(?:\s+after|\s*[（(])\s*(\d+)s/iu.exec(
      raw,
    );
  if (startupTimeout) {
    const seconds = Number(startupTimeout[2]);
    return {
      code: 'startup_timeout',
      raw,
      timeoutSeconds: seconds,
      message: isZh
        ? `Codex ${startupTimeout[1]} 在 ${seconds}s 内未响应，已终止。`
        : `Codex ${startupTimeout[1]} did not respond within ${seconds}s and was terminated.`,
    };
  }

  const firstEventTimeout =
    /Codex turn 已启动，但 (\d+)s 内未收到模型或工具事件，已终止/u.exec(raw) ??
    /Codex turn started,?\s*but no model or tool events(?: were)? received within (\d+)s/iu.exec(
      raw,
    );
  if (firstEventTimeout) {
    const seconds = Number(firstEventTimeout[1]);
    return {
      code: 'first_event_timeout',
      raw,
      timeoutSeconds: seconds,
      message: isZh
        ? `Codex turn 已启动，但 ${seconds}s 内没有模型或工具事件，已终止。`
        : `Codex turn started, but no model or tool events arrived within ${seconds}s and it was terminated.`,
    };
  }

  if (
    /Codex (?:initialize|initialized|thread\/start|turn\/start) 写入失败/u.test(raw) ||
    /Codex ugs-(?:init|thread-start|turn-start) 失败/u.test(raw) ||
    /Codex (?:initialize|initialized|thread\/start|turn\/start) write failed/iu.test(raw) ||
    /Codex ugs-(?:init|thread-start|turn-start) failed/iu.test(raw)
  ) {
    return {
      code: 'protocol',
      raw,
      message: raw,
    };
  }

  const interrupted =
    /CLI "([^"]+)" 已由用户中断/u.exec(raw) ??
    /CLI "([^"]+)" (?:was )?interrupted by (?:the )?user/iu.exec(raw);
  if (interrupted) {
    return {
      code: 'interrupted',
      raw,
      cli: interrupted[1],
      message: isZh
        ? `CLI "${interrupted[1]}" 已由用户中断。`
        : `CLI "${interrupted[1]}" was interrupted by user.`,
    };
  }

  const emptyCliSuccess =
    /CLI "([^"]+)" 未产生任何回复就退出[（(]退出码 0[）)][：:]\s*([\s\S]*)/u.exec(raw) ??
    /CLI "([^"]+)" exited without (?:producing )?(?:any )?(?:reply|response|output)\s*[（(]exit code 0[）)][：:]\s*([\s\S]*)/iu.exec(
      raw,
    );
  if (emptyCliSuccess) {
    const detail = emptyCliSuccess[2].trim();
    return {
      code: 'exit',
      raw,
      cli: emptyCliSuccess[1],
      exitCode: 0,
      message: isZh
        ? `CLI "${emptyCliSuccess[1]}" 已退出但未返回模型内容${
            detail ? `: ${detail}` : '（上游可能返回空响应、鉴权失败或过载）'
          }。`
        : `CLI "${emptyCliSuccess[1]}" exited without returning model content${
            detail ? `: ${detail}` : ' (upstream may have returned an empty response, auth error, or overload)'
          }.`,
    };
  }

  const exit =
    /CLI "([^"]+)" 退出码 (-?\d+):\s*([\s\S]*)/u.exec(raw) ??
    /CLI "([^"]+)" exited with code (-?\d+):\s*([\s\S]*)/iu.exec(raw);
  if (exit) {
    const detail = exit[3]?.trim();
    return {
      code: 'exit',
      raw,
      cli: exit[1],
      exitCode: Number(exit[2]),
      message: isZh
        ? `CLI "${exit[1]}" 退出码 ${exit[2]}${detail ? `: ${detail}` : ''}`
        : `CLI "${exit[1]}" exited with code ${exit[2]}${detail ? `: ${detail}` : ''}`,
    };
  }

  const spawn =
    /(?:无法)?启动 CLI "([^"]+)"(?:\s*失败)?[：:]\s*([\s\S]*)/u.exec(raw) ??
    /(?:Failed to launch|Unable to start) CLI "([^"]+)"[：:]\s*([\s\S]*)/iu.exec(raw);
  if (spawn) {
    return {
      code: 'spawn',
      raw,
      cli: spawn[1],
      message: isZh
        ? `无法启动 CLI "${spawn[1]}"：${spawn[2].trim()}`
        : `Unable to start CLI "${spawn[1]}": ${spawn[2].trim()}`,
    };
  }

  const wait =
    /等待 CLI "([^"]+)" 失败[：:]\s*([\s\S]*)/u.exec(raw) ??
    /Failed waiting for CLI "([^"]+)"[：:]\s*([\s\S]*)/iu.exec(raw);
  if (wait) {
    return {
      code: 'wait',
      raw,
      cli: wait[1],
      message: isZh
        ? `等待 CLI "${wait[1]}" 结束失败：${wait[2].trim()}`
        : `Failed waiting for CLI "${wait[1]}" to finish: ${wait[2].trim()}`,
    };
  }

  return { code: 'unknown', raw, message: raw || (isZh ? '未知错误' : 'Unknown error') };
}

/**
 * Failure codes worth re-attempting automatically. These are transient or
 * non-deterministic. User interruptions, a missing desktop backend, and
 * unresolvable launch errors are NOT retried.
 */
export const RETRYABLE_FAILURE_CODES: ReadonlySet<RunFailureCode> = new Set([
  'timeout',
  'idle_timeout',
  'startup_timeout',
  'first_event_timeout',
  'exit',
  'wait',
  'unknown',
]);

export function isRetryable(failure: RunFailure): boolean {
  return RETRYABLE_FAILURE_CODES.has(failure.code);
}

export function failureTitle(failure: RunFailure, locale?: string): string {
  const isZh = locale === undefined || locale === 'zh-CN';
  switch (failure.code) {
    case 'timeout':
      return isZh ? '超时' : 'Timed out';
    case 'idle_timeout':
      return isZh ? '空转超时' : 'Idle timeout';
    case 'startup_timeout':
      return isZh ? '启动超时' : 'Startup timeout';
    case 'first_event_timeout':
      return isZh ? '首事件超时' : 'First-event timeout';
    case 'protocol':
      return isZh ? '协议失败' : 'Protocol error';
    case 'interrupted':
      return isZh ? '已中断' : 'Interrupted';
    case 'exit':
      return isZh ? '执行失败' : 'Execution failed';
    case 'spawn':
      return isZh ? '启动失败' : 'Launch failed';
    case 'backend':
      return isZh ? '后端不可用' : 'Backend unavailable';
    case 'wait':
      return isZh ? '等待失败' : 'Wait failed';
    default:
      return isZh ? '失败' : 'Failed';
  }
}

export function formatFailureLine(
  label: string,
  failure: RunFailure,
  locale?: string,
): string {
  return `✗ ${label} ${failureTitle(failure, locale)}: ${failure.message}`;
}

export function runFailureMeta(
  node: IRNode,
  adapter: string,
  failure: RunFailure,
): Record<string, unknown> {
  return {
    code: failure.code,
    message: failure.message,
    raw: failure.raw,
    adapter,
    nodeId: node.id,
    nodeLabel: node.label ?? node.type,
    nodeType: node.type,
    occurredAt: Date.now(),
    ...(failure.cli ? { cli: failure.cli } : {}),
    ...(failure.exitCode == null ? {} : { exitCode: failure.exitCode }),
    ...(failure.timeoutSeconds == null
      ? {}
      : { timeoutSeconds: failure.timeoutSeconds }),
    ...(failure.idleTimeoutSeconds == null
      ? {}
      : { idleTimeoutSeconds: failure.idleTimeoutSeconds }),
  };
}
