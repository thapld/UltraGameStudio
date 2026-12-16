import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import {
  imageProviderById,
  imageProviderDisplayLabel,
  imageProviderReady,
  loadImageGenerationSettings,
  type ImageGenerationSettings,
} from '@/lib/imageGeneration';
import {
  loadMusicGenerationSettings,
  musicProviderById,
  musicProviderDisplayLabel,
  musicProviderReady,
  type MusicGenerationSettings,
} from '@/lib/musicGeneration';
import {
  loadThreeDGenerationSettings,
  threeDProviderById,
  threeDProviderDisplayLabel,
  threeDProviderReady,
  type ThreeDGenerationSettings,
} from '@/lib/threeDGeneration';
import {
  loadVideoGenerationSettings,
  videoProviderById,
  videoProviderDisplayLabel,
  videoProviderReady,
  type VideoGenerationSettings,
} from '@/lib/videoGeneration';
import {
  animationProviderById,
  animationProviderDisplayLabel,
  animationProviderReady,
  loadAnimationGenerationSettings,
  type AnimationGenerationSettings,
} from '@/lib/animationGeneration';
import {
  loadSpeechGenerationSettings,
  speechProviderById,
  speechProviderDisplayLabel,
  speechProviderReady,
  type SpeechGenerationSettings,
} from '@/lib/speechGeneration';
import {
  type SpriteGenerationSettings,
} from '@/lib/spriteGeneration';
import {
  loadUiDesignChannelSettings,
  uiDesignChannelById,
  uiDesignChannelReady,
  type UiDesignChannelSettings,
} from '@/lib/uiDesignChannels';
import {
  loadMeshLibrarySettings,
  meshLibraryById,
  meshLibraryDisplayLabel,
  type MeshLibraryAccountSettings,
} from '@/lib/meshLibrary';

export type SlashGuardChannel =
  | 'image'
  | 'music'
  | 'threeD'
  | 'video'
  | 'animation'
  | 'speech'
  | 'sprite'
  | 'comfyui'
  | 'ui'
  | 'meshSearch';

export interface SlashCommandGuardResult {
  ok: boolean;
  channel: SlashGuardChannel;
  message?: string;
}

export interface SlashCommandGuardSettings {
  image?: ImageGenerationSettings;
  music?: MusicGenerationSettings;
  threeD?: ThreeDGenerationSettings;
  video?: VideoGenerationSettings;
  animation?: AnimationGenerationSettings;
  speech?: SpeechGenerationSettings;
  sprite?: SpriteGenerationSettings;
  ui?: UiDesignChannelSettings;
  meshLibrary?: MeshLibraryAccountSettings;
}

const GENERATION_COMMANDS: Array<{
  channel: SlashGuardChannel;
  pattern: RegExp;
}> = [
  {
    channel: 'image',
    pattern: /^\/(?:image|img|draw|生图|画图|绘图|出图|image-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'music',
    pattern: /^\/(?:music|song|audio|compose|作曲|音乐|生成音乐|music-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'video',
    pattern: /^\/(?:video|movie|film|clip|视频|生成视频|短片|video-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'animation',
    pattern: /^\/(?:anim|animation|motion|mocap|动画|动作|动作库|anim-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'speech',
    pattern: /^\/(?:tts|speak|speech|say|voice|配音|朗读|语音|念|speech-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'sprite',
    pattern: /^\/(?:sprite|spritesheet|sprite-sheet|精灵|精灵图|序列帧|sprite-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'threeD',
    pattern: /^\/(?:3d|3d-model|model3d|three-d|三维|3d模型|生成3d|mesh-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'comfyui',
    pattern: /^\/(?:comfyui-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'ui',
    pattern: /^\/(?:ui-mode-start)(?:\s|$)/iu,
  },
  {
    channel: 'meshSearch',
    pattern: /^\/(?:mesh-search|model-search|asset-search|搜模型|搜索模型|找模型)(?:\s|$)/iu,
  },
];

function commandChannelFromText(text: string): SlashGuardChannel | null {
  const normalized = text.trim();
  if (!normalized.startsWith('/')) return null;
  return GENERATION_COMMANDS.find((item) => item.pattern.test(normalized))
    ?.channel ?? null;
}

function modeChannelFromComposer(composer: {
  imageMode?: boolean;
  musicMode?: boolean;
  threeDMode?: boolean;
  videoMode?: boolean;
  animationMode?: boolean;
  speechMode?: boolean;
  spriteMode?: boolean;
  comfyMode?: boolean;
  uiMode?: boolean;
}): SlashGuardChannel | null {
  if (composer.imageMode) return 'image';
  if (composer.musicMode) return 'music';
  if (composer.threeDMode) return 'threeD';
  if (composer.videoMode) return 'video';
  if (composer.animationMode) return 'animation';
  if (composer.speechMode) return 'speech';
  if (composer.spriteMode) return 'sprite';
  if (composer.comfyMode) return 'comfyui';
  if (composer.uiMode) return 'ui';
  return null;
}

function readyResult(channel: SlashGuardChannel): SlashCommandGuardResult {
  return { ok: true, channel };
}

function blocked(
  channel: SlashGuardChannel,
  message: string,
): SlashCommandGuardResult {
  return { ok: false, channel, message };
}

function isZhGuardLocale(locale?: Locale): boolean {
  // Keep no-arg Chinese fallback for legacy unit tests; UI callers pass active locale.
  return locale === undefined || locale === 'zh-CN';
}

function imageGuard(
  channel: SlashGuardChannel,
  settings = loadImageGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (imageProviderReady(settings.preferredProviderId, settings)) {
    return readyResult(channel);
  }
  const isZh = isZhGuardLocale(locale);
  const provider = imageProviderById(settings.preferredProviderId, settings);
  const label = provider
    ? imageProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, settings)
    : isZh
      ? '当前生图 Provider'
      : 'the selected image provider';
  return blocked(
    channel,
    isZh
      ? `当前指令需要生图渠道（${label} 未配置完成），请先到设置 > 生图 配置当前 Provider。`
      : `This command requires an image channel (${label} is not configured). Configure the selected provider in Settings > Image Generation first.`,
  );
}

function musicGuard(
  settings = loadMusicGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (musicProviderReady(settings.preferredProviderId, settings)) {
    return readyResult('music');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = musicProviderById(settings.preferredProviderId, settings);
  const label = musicProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, settings);
  return blocked(
    'music',
    isZh
      ? `当前指令需要音乐渠道（${label} 未配置完成），请先到设置 > 音乐渠道 配置可用 Provider。`
      : `This command requires a music channel (${label} is not configured). Configure an available provider in Settings > Music Generation first.`,
  );
}

function threeDGuard(
  settings = loadThreeDGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (threeDProviderReady(settings.preferredProviderId, settings)) {
    return readyResult('threeD');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = threeDProviderById(settings.preferredProviderId, settings);
  const label = provider
    ? threeDProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, settings)
    : isZh
      ? '当前 3D Provider'
      : 'the selected 3D provider';
  return blocked(
    'threeD',
    isZh
      ? `当前指令需要 3D 生成渠道（${label} 未配置完成），请先到设置 > 3D 渠道 配置当前 Provider。`
      : `This command requires a 3D generation channel (${label} is not configured). Configure the selected provider in Settings > 3D Generation first.`,
  );
}

function videoGuard(
  settings = loadVideoGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (videoProviderReady(settings.preferredProviderId, settings)) {
    return readyResult('video');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = videoProviderById(settings.preferredProviderId, settings);
  const label = videoProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, settings);
  return blocked(
    'video',
    isZh
      ? `当前指令需要视频渠道（${label} 未配置完成），请先到设置 > 视频渠道 配置可用 Provider。`
      : `This command requires a video channel (${label} is not configured). Configure an available provider in Settings > Video Generation first.`,
  );
}

function animationGuard(
  settings = loadAnimationGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (animationProviderReady(settings.preferredProviderId, settings)) {
    return readyResult('animation');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = animationProviderById(settings.preferredProviderId);
  const label = animationProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE);
  return blocked(
    'animation',
    isZh
      ? `当前指令需要动画渠道（${label} 未配置完成），请先到设置 > 动画渠道启用 Mixamo 或配置可用 Provider。`
      : `This command requires an animation channel (${label} is not configured). Enable Mixamo or configure an available provider in Settings > Animation first.`,
  );
}

function speechGuard(
  settings = loadSpeechGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (speechProviderReady(settings.preferredProviderId, settings)) {
    return readyResult('speech');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = speechProviderById(settings.preferredProviderId, settings);
  const label = speechProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, settings);
  return blocked(
    'speech',
    isZh
      ? `当前指令需要语音渠道（${label} 未配置完成），请先到设置 > 语音渠道 配置可用 Provider。`
      : `This command requires a speech channel (${label} is not configured). Configure an available provider in Settings > Speech Generation first.`,
  );
}

function spriteGuard(
  imageSettings = loadImageGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (imageProviderReady(imageSettings.preferredProviderId, imageSettings)) {
    return readyResult('sprite');
  }
  const isZh = isZhGuardLocale(locale);
  const provider = imageProviderById(imageSettings.preferredProviderId, imageSettings);
  const label = imageProviderDisplayLabel(provider, isZh ? 'zh-CN' : DEFAULT_LOCALE, imageSettings);
  return blocked(
    'sprite',
    isZh
      ? `当前 Sprite 指令会复用生图渠道（${label} 未配置完成），请先到设置 > 生图 配置当前图片 Provider。`
      : `This Sprite command reuses the image channel (${label} is not configured). Configure the selected image provider in Settings > Image Generation first.`,
  );
}

function comfyGuard(
  imageSettings = loadImageGenerationSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  const comfyProviderReady = imageProviderReady('local-comfyui', imageSettings);
  if (comfyProviderReady) return readyResult('comfyui');
  const isZh = isZhGuardLocale(locale);
  return blocked(
    'comfyui',
    isZh
      ? '当前指令需要 ComfyUI 渠道，请先到设置 > 生图 配置 ComfyUI（本地/远程）的地址。通常是 http://127.0.0.1:8188。'
      : 'This command requires ComfyUI. Configure the local or remote ComfyUI URL (usually http://127.0.0.1:8188) in Settings > Image Generation first.',
  );
}

function uiGuard(
  settings = loadUiDesignChannelSettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (uiDesignChannelReady(settings.preferredChannelId, settings)) {
    return readyResult('ui');
  }
  const isZh = isZhGuardLocale(locale);
  const channel = uiDesignChannelById(settings.preferredChannelId);
  return blocked(
    'ui',
    isZh
      ? `当前指令需要 UI 设计渠道（${channel.label} 未配置完成），请先到设置 > UI 渠道 配置默认渠道。`
      : `This command requires a UI design channel (${channel.label} is not configured). Configure the default channel in Settings > UI Channels first.`,
  );
}

function meshSearchGuard(
  settings = loadMeshLibrarySettings(),
  locale?: Locale,
): SlashCommandGuardResult {
  if (settings.enabledIds.length > 0) return readyResult('meshSearch');
  const isZh = isZhGuardLocale(locale);
  const poly = meshLibraryById('polyhaven', settings);
  const fallback = poly
    ? meshLibraryDisplayLabel(poly, isZh ? 'zh-CN' : DEFAULT_LOCALE)
    : 'Poly Haven';
  return blocked(
    'meshSearch',
    isZh
      ? `当前指令需要在线模型库，请先到设置 > 在线模型库 启用至少一个库，例如 ${fallback}。`
      : `This command requires an online model library. Enable at least one library (such as ${fallback}) in Settings > Model Libraries first.`,
  );
}

export function guardSlashCommandChannel(
  channel: SlashGuardChannel,
  settings: SlashCommandGuardSettings = {},
  locale?: Locale,
): SlashCommandGuardResult {
  switch (channel) {
    case 'image':
      return imageGuard('image', settings.image, locale);
    case 'music':
      return musicGuard(settings.music, locale);
    case 'threeD':
      return threeDGuard(settings.threeD, locale);
    case 'video':
      return videoGuard(settings.video, locale);
    case 'animation':
      return animationGuard(settings.animation, locale);
    case 'speech':
      return speechGuard(settings.speech, locale);
    case 'sprite':
      return spriteGuard(settings.image, locale);
    case 'comfyui':
      return comfyGuard(settings.image, locale);
    case 'ui':
      return uiGuard(settings.ui, locale);
    case 'meshSearch':
      return meshSearchGuard(settings.meshLibrary, locale);
    default:
      return readyResult(channel);
  }
}

export function guardSlashCommandText(
  text: string,
  composer: Parameters<typeof modeChannelFromComposer>[0],
  settings: SlashCommandGuardSettings = {},
  locale?: Locale,
): SlashCommandGuardResult | null {
  const channel = slashGuardChannelForText(text, composer);
  return channel ? guardSlashCommandChannel(channel, settings, locale) : null;
}

export function slashGuardChannelForText(
  text: string,
  composer: Parameters<typeof modeChannelFromComposer>[0],
): SlashGuardChannel | null {
  const commandChannel = commandChannelFromText(text);
  return commandChannel ?? (text.trim().startsWith('/') ? null : modeChannelFromComposer(composer));
}
