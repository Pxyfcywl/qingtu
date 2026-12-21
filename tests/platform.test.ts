import { describe, expect, it } from 'vitest';
import { isMarkdownSelectShortcut, resolveStorageDirectory } from '../src/domain/platform';

describe('macOS 与 Windows 跨平台路径和快捷键适配', () => {
  it('资料库初始化路径按平台分隔符拼接，不产生反斜杠文件名', () => {
    expect(resolveStorageDirectory('/Users/test/Documents', false)).toBe('/Users/test/Documents/轻图资料库');
    expect(resolveStorageDirectory('/Users/test/Documents/', false)).toBe('/Users/test/Documents/轻图资料库');
    expect(resolveStorageDirectory('/', false)).toBe('/轻图资料库');
    expect(resolveStorageDirectory('/Users/test/轻图资料库', true)).toBe('/Users/test/轻图资料库');
    expect(resolveStorageDirectory('C:\\Users\\test\\Documents', false)).toBe('C:\\Users\\test\\Documents\\轻图资料库');
    expect(resolveStorageDirectory('D:\\', false)).toBe('D:\\轻图资料库');
    expect(resolveStorageDirectory('D:\\轻图资料库', true)).toBe('D:\\轻图资料库');
  });

  it('Alt+A 与 macOS Option+A (key="å", code="KeyA") 均可识别，且排除输入法与组合修饰键', () => {
    const base = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false };
    expect(isMarkdownSelectShortcut({ ...base, key: 'a', code: 'KeyA' })).toBe(true);
    expect(isMarkdownSelectShortcut({ ...base, key: 'A', code: 'KeyA' })).toBe(true);
    expect(isMarkdownSelectShortcut({ ...base, key: 'å', code: 'KeyA' })).toBe(true);
    expect(isMarkdownSelectShortcut({ ...base, key: 'å', code: 'KeyA', isComposing: true })).toBe(false);
    expect(isMarkdownSelectShortcut({ ...base, key: 'å', code: 'KeyA', metaKey: true })).toBe(false);
    expect(isMarkdownSelectShortcut({ ...base, key: 'å', code: 'KeyA', shiftKey: true })).toBe(false);
    expect(isMarkdownSelectShortcut({ ...base, key: 'b', code: 'KeyB' })).toBe(false);
  });
});
