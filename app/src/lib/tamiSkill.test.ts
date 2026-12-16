import { describe, expect, it, vi } from 'vitest';
import {
  buildTamiSkillInstruction,
  isTamiReskinIntent,
  resolveTamiSkillPromptBlock,
} from './tamiSkill';

describe('tamiSkill', () => {
  it('detects Vietnamese and English Tami/reskin intents without matching ordinary chat', () => {
    expect(isTamiReskinIntent('Reskin toàn bộ art game hero-clash trên Tami sang phong cách cyberpunk')).toBe(true);
    expect(isTamiReskinIntent('Đổi skin bộ icon và splash sang Noel rồi tạo draft set')).toBe(true);
    expect(isTamiReskinIntent('Thay skin icon nhân vật sang chủ đề Tết')).toBe(true);
    expect(isTamiReskinIntent('Pull art_set and upload item_art for blade-7')).toBe(true);
    expect(isTamiReskinIntent('Kiểm tra banner_home và maintenance_art')).toBe(true);

    expect(isTamiReskinIntent('Fix the TypeScript build error in auth.ts')).toBe(false);
    expect(isTamiReskinIntent('Viết giúp tôi hàm sắp xếp mảng nhanh')).toBe(false);
    expect(isTamiReskinIntent('Generate a fantasy forest background image')).toBe(false);
  });

  it('auto-loads skill block when prompt matches or workspace has .tami-reskin/manifest.json, and omits it on ordinary chat', async () => {
    const fileExistsMock = vi.fn(async () => false);

    const ordinary = await resolveTamiSkillPromptBlock({
      prompt: 'Fix the login unit test',
      workspacePath: '/ws/normal-app',
      fileExistsFn: fileExistsMock,
    });
    expect(ordinary).toBe('');

    const byPrompt = await resolveTamiSkillPromptBlock({
      prompt: 'Hãy reskin bộ art trên Tami giúp tôi',
      workspacePath: '/ws/normal-app',
      fileExistsFn: fileExistsMock,
    });
    expect(byPrompt).toContain('tami');
    expect(byPrompt).toContain('removeBackground');
    expect(byPrompt).toContain('CoW');
    expect(byPrompt).not.toMatch(/tami_sk_/);

    const manifestExists = vi.fn(async (p: string) =>
      p.endsWith('.tami-reskin/manifest.json'),
    );
    const byManifest = await resolveTamiSkillPromptBlock({
      prompt: 'Check the icon dimensions and upload draft',
      workspacePath: '/ws/tami-game',
      fileExistsFn: manifestExists,
    });
    expect(byManifest).toContain('UGS_TOOLS_CLI');

    const compact = buildTamiSkillInstruction(true);
    expect(compact.length).toBeLessThanOrEqual(650);
    expect(compact).toContain('tami');
  });
});
