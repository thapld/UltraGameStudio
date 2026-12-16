import { describe, expect, it } from 'vitest';
import { formatWorkspaceDisplayName } from '@/lib/workspaceHistory';
import {
  DEFAULT_WORKSPACE_NAME,
  UNASSIGNED_WORKSPACE_NAME,
} from '@/store/history/constants';

describe('formatWorkspaceDisplayName', () => {
  it('maps sentinel Chinese workspace names to English by default and under en-US', () => {
    expect(formatWorkspaceDisplayName(UNASSIGNED_WORKSPACE_NAME)).toBe('No workspace');
    expect(formatWorkspaceDisplayName(UNASSIGNED_WORKSPACE_NAME, 'en-US')).toBe('No workspace');
    expect(formatWorkspaceDisplayName(DEFAULT_WORKSPACE_NAME)).toBe('Default workspace');
    expect(formatWorkspaceDisplayName(DEFAULT_WORKSPACE_NAME, 'en-US')).toBe('Default workspace');
  });

  it('maps sentinel names to English for other non-Chinese locales as well', () => {
    expect(formatWorkspaceDisplayName(UNASSIGNED_WORKSPACE_NAME, 'ja-JP')).toBe('No workspace');
    expect(formatWorkspaceDisplayName(DEFAULT_WORKSPACE_NAME, 'fr-FR')).toBe('Default workspace');
  });

  it('preserves sentinel Chinese names verbatim under zh-CN', () => {
    expect(formatWorkspaceDisplayName(UNASSIGNED_WORKSPACE_NAME, 'zh-CN')).toBe('未指定工作区');
    expect(formatWorkspaceDisplayName(DEFAULT_WORKSPACE_NAME, 'zh-CN')).toBe('默认工作区');
  });

  it('passes through custom project names unchanged across locales', () => {
    expect(formatWorkspaceDisplayName('UltraGameStudio', 'en-US')).toBe('UltraGameStudio');
    expect(formatWorkspaceDisplayName('我的游戏项目', 'en-US')).toBe('我的游戏项目');
    expect(formatWorkspaceDisplayName('UltraGameStudio', 'zh-CN')).toBe('UltraGameStudio');
  });
});
