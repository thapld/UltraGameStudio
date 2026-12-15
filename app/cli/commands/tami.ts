import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_IMAGE_GENERATION_SETTINGS,
  type ImageGenerationRequest,
  type ImageGenerationResult,
  type ImageGenerationSettings,
} from '../../src/lib/imageGeneration';
import {
  DEFAULT_TAMI_BASE_URL,
  TamiClient,
  redactTamiSecrets,
} from '../../src/lib/tamiClient';
import {
  TamiReskinOrchestrator,
  type ReskinFsAdapter,
} from '../../src/lib/tamiReskinOrchestrator';
import { CliError } from '../utils/fs';
import type { GlobalOptions } from '../utils/format';

export interface TamiCliOptions extends GlobalOptions {
  set?: string;
  slot?: string;
  prompt?: string;
  name?: string;
  out?: string;
  yes?: boolean;
  confirmLiveActivate?: boolean;
  reason?: string;
  model?: string;
}

export interface TamiCliDeps {
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  generateImageFn?: (
    request: ImageGenerationRequest,
    settings?: ImageGenerationSettings,
  ) => Promise<ImageGenerationResult>;
}

export function createNodeReskinFs(): ReskinFsAdapter {
  return {
    async mkdir(dirPath: string): Promise<void> {
      await mkdir(dirPath, { recursive: true });
    },
    async readText(filePath: string): Promise<string | null> {
      try {
        return await readFile(filePath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    async writeText(filePath: string, content: string): Promise<void> {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, content, 'utf8');
    },
    async readBinary(filePath: string): Promise<Uint8Array | null> {
      try {
        const buf = await readFile(filePath);
        return new Uint8Array(buf);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    async writeBinary(filePath: string, bytes: Uint8Array): Promise<number> {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, bytes);
      return bytes.byteLength;
    },
  };
}

function buildFlowRouterImageSettings(
  env: NodeJS.ProcessEnv,
  model?: string,
): ImageGenerationSettings {
  const apiKey = env.FLOW_ROUTER_API_KEY?.trim() ?? '';
  const baseUrl = env.FLOW_ROUTER_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
  return {
    ...DEFAULT_IMAGE_GENERATION_SETTINGS,
    preferredProviderId: 'flow-router',
    providerKeys: apiKey ? { 'flow-router': apiKey } : {},
    providerBaseUrls: baseUrl ? { 'flow-router': baseUrl } : {},
    providerModels: model?.trim() ? { 'flow-router': model.trim() } : {},
  };
}

function writeRedactedStdout(
  data: unknown,
  opts: TamiCliOptions,
  secrets: string[],
  humanSummary?: string,
): void {
  const text =
    opts.json || !humanSummary
      ? JSON.stringify(data, null, 2)
      : humanSummary;
  const safe = redactTamiSecrets(text, secrets);
  process.stdout.write(safe.endsWith('\n') ? safe : `${safe}\n`);
}

function requireArg(
  value: string | undefined,
  label: string,
  secrets: string[],
): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    throw new CliError(
      redactTamiSecrets(`Missing required argument: ${label}`, secrets),
      1,
    );
  }
  return trimmed;
}

export async function runTami(
  action: string,
  args: string[] = [],
  opts: TamiCliOptions = {},
  deps: TamiCliDeps = {},
): Promise<number> {
  const env = deps.env ?? process.env;
  const tamiApiKey = env.TAMI_API_KEY?.trim() ?? '';
  const flowRouterKey = env.FLOW_ROUTER_API_KEY?.trim() ?? '';
  const secrets = [tamiApiKey, flowRouterKey].filter(Boolean);
  const baseUrl = env.TAMI_BASE_URL?.trim() || DEFAULT_TAMI_BASE_URL;
  const workspaceDir = resolve(process.cwd(), opts.out?.trim() || '.');

  const client = new TamiClient({
    apiKey: tamiApiKey,
    baseUrl,
    fetchFn: deps.fetchFn,
  });

  const orchestrator = new TamiReskinOrchestrator({
    client,
    fs: createNodeReskinFs(),
    workspaceDir,
    imageSettings: buildFlowRouterImageSettings(env, opts.model),
    generateImageFn: deps.generateImageFn,
  });

  try {
    switch (action) {
      case 'games': {
        const games = await client.listGames();
        writeRedactedStdout(
          games,
          opts,
          secrets,
          games.map((g) => `${g.slug}\t${g.name}`).join('\n') || 'No games found.',
        );
        return 0;
      }

      case 'sets': {
        const gameSlug = requireArg(args[0], '<gameSlug>', secrets);
        const [sets, active] = await Promise.all([
          client.listArtSets(gameSlug),
          client.getActiveArtSet(gameSlug),
        ]);
        const payload = {
          gameSlug,
          activeSetId: active?.setId ?? null,
          sets,
        };
        writeRedactedStdout(
          payload,
          opts,
          secrets,
          sets
            .map(
              (s) =>
                `${s.setId}\t${s.status}${s.setId === active?.setId ? ' (active)' : ''}\t${s.name ?? ''}`,
            )
            .join('\n') || 'No art sets found.',
        );
        return 0;
      }

      case 'pull': {
        const gameSlug = requireArg(args[0], '<gameSlug>', secrets);
        const result = await orchestrator.pull({
          gameSlug,
          setId: opts.set,
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Pulled ${result.pulledSlots.length} slot(s) from set ${result.sourceSetId} -> ${result.manifestPath}`,
        );
        return 0;
      }

      case 'pilot': {
        const gameSlug = requireArg(args[0], '<gameSlug>', secrets);
        const prompt =
          opts.prompt?.trim() ||
          `Reskin ${gameSlug} art preserving exact layout and proportions`;
        const result = await orchestrator.pilot({
          gameSlug,
          slotKey: opts.slot,
          prompt,
          model: opts.model,
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Pilot completed for ${result.slotKey} (${result.size}) -> ${result.outputPath}`,
        );
        return 0;
      }

      case 'batch': {
        const gameSlug = requireArg(args[0], '<gameSlug>', secrets);
        const prompt =
          opts.prompt?.trim() ||
          `Reskin ${gameSlug} art preserving exact layout and proportions`;
        const result = await orchestrator.batch({
          gameSlug,
          slotKeys: opts.slot ? [opts.slot] : undefined,
          prompt,
          model: opts.model,
          confirmed: Boolean(opts.yes),
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Batch completed ${result.items.length} slot(s) for ${result.gameSlug}`,
        );
        return 0;
      }

      case 'publish': {
        const gameSlug = requireArg(args[0], '<gameSlug>', secrets);
        const result = await orchestrator.publish({
          gameSlug,
          draftName: opts.name,
          draftSetId: opts.set,
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Published ${result.uploadedSlots.length} slot(s) to draft ${result.draftSetId} (strategy=${result.strategy}, activated=false)`,
        );
        return 0;
      }

      case 'preview': {
        const setId = requireArg(args[0], '<setId>', secrets);
        const gameSlug = requireArg(args[1], '<gameSlug>', secrets);
        const preview = await client.previewArtSet(setId, gameSlug);
        writeRedactedStdout(preview, opts, secrets);
        return 0;
      }

      case 'item-upload': {
        const itemId = requireArg(args[0], '<itemId>', secrets);
        const gameSlug = requireArg(args[1], '<gameSlug>', secrets);
        const filePath = requireArg(args[2], '<filePath>', secrets);
        const result = await orchestrator.itemUpload({
          itemId,
          gameSlug,
          slot: opts.slot ?? 'icon',
          filePath: resolve(process.cwd(), filePath),
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Uploaded item_art ${itemId} (${gameSlug})${result.backupPath ? ` | backup=${result.backupPath} (${result.backupBytes} bytes)` : ''}`,
        );
        return 0;
      }

      case 'activate': {
        const setId = requireArg(args[0], '<setId>', secrets);
        const gameSlug = requireArg(args[1], '<gameSlug>', secrets);
        if (opts.confirmLiveActivate !== true) {
          throw new CliError(
            'Refusing live activation without --confirm-live-activate.',
            1,
          );
        }
        const result = await client.activateArtSet(setId, {
          gameSlug,
          reason: opts.reason,
          confirmLiveActivate: true,
        });
        writeRedactedStdout(
          result,
          opts,
          secrets,
          `Activated art set ${setId} for ${gameSlug}`,
        );
        return 0;
      }

      default:
        throw new CliError(
          `Unknown tami subcommand "${action}". Supported: games, sets, pull, pilot, batch, publish, preview, item-upload, activate.`,
          1,
        );
    }
  } catch (err) {
    if (err instanceof CliError) {
      throw new CliError(redactTamiSecrets(err.message, secrets), err.exitCode);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new CliError(redactTamiSecrets(msg, secrets), 1);
  }
}
