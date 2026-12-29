import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildWidgetDocument,
  isHtmlWidgetLanguage,
  isPreviewableHtmlBlock,
  looksLikeStandaloneHtmlWidget,
} from '../src/domain/html-widget';
import { parseMarkdownDocument, serializeMarkdownDocument } from '../src/domain/markdown-document';
import { presentationParts } from '../src/domain/presentation';

describe('Gemini 风格交互式 HTML 组件支持', () => {
  it('识别 html-widget / widget / interactive / gemini 围栏语言与可预览 html 代码块', () => {
    for (const lang of ['html-widget', 'widget', 'interactive', 'gemini', 'HTML-WIDGET', ' Gemini ']) {
      expect(isHtmlWidgetLanguage(lang)).toBe(true);
    }
    expect(isHtmlWidgetLanguage('html')).toBe(false);
    expect(isHtmlWidgetLanguage('python')).toBe(false);

    expect(isPreviewableHtmlBlock('html', '<div class="box"><button>点我</button></div>')).toBe(true);
    expect(isPreviewableHtmlBlock('python', 'print("<div>")')).toBe(false);
  });

  it('智能识别直接从 Gemini 复制代码或浏览器 Copy outerHTML 的无围栏完整 HTML', () => {
    const fullDoc = `<!DOCTYPE html>\n<html>\n<head><style>.box{color:#fff}</style></head>\n<body><div class="box">Hello</div><script>console.log(1)</script></body>\n</html>`;
    const outerHtml = `<html lang="zh"><head></head><body><svg viewBox="0 0 10 10"></svg></body></html>`;
    const fragment = `<style>.card{padding:12px}</style>\n<div class="card"><button onclick="run()">下一步</button></div>\n<script>function run(){}</script>`;

    expect(looksLikeStandaloneHtmlWidget(fullDoc)).toBe(true);
    expect(looksLikeStandaloneHtmlWidget(outerHtml)).toBe(true);
    expect(looksLikeStandaloneHtmlWidget(fragment)).toBe(true);

    expect(looksLikeStandaloneHtmlWidget('普通 Markdown 段落，提到 <div> 标签但不是组件')).toBe(false);
    expect(looksLikeStandaloneHtmlWidget('# 标题\n\n- 列表项 1\n- 列表项 2')).toBe(false);
  });

  it('沙盒文档注入低优先级 Gemini 主题兜底变量、高度自适应桥接、BFC 外边距闭合与纵向滚动锁定', () => {
    const doc = buildWidgetDocument('<svg viewBox="0 0 820 440" style="margin:12px auto"></svg>', 'qw-test-1', false);
    expect(doc).toContain(':where(:root)');
    expect(doc).toContain('--foreground:');
    expect(doc).toContain('display: flow-root !important');
    expect(doc).toContain('overflow-y: hidden !important');
    expect(doc).toContain('qingtu-widget-resize');
    expect(doc).toContain('qingtu-widget-escape');
    expect(doc).toContain('"qw-test-1"');
    expect(doc).toContain('<svg viewBox="0 0 820 440"');
  });

  it('1:1 复刻的两套 Gemini 交互式论文组件示例可完整双向无损解析与序列化，且在幻灯片中保持完整块不拆碎', () => {
    const examplePath = resolve(__dirname, '../docs/examples/gemini-interactive-widgets.md');
    const markdown = readFileSync(examplePath, 'utf8');
    const parsed = parseMarkdownDocument(markdown);

    const widgets = (parsed.content ?? []).filter(
      node => node.type === 'codeBlock' && isHtmlWidgetLanguage(String(node.attrs?.language ?? ''))
    );
    expect(widgets.length).toBe(2);

    const serialized = serializeMarkdownDocument(parsed);
    expect(serialized).not.toContain('qingtu-node-json');
    expect(serialized).toContain('```html-widget');

    const reparsed = parseMarkdownDocument(serialized);
    expect(reparsed).toEqual(parsed);

    // Slide presentation treats html-widget as an atomic visual block (never splits code lines across slides)
    const parts = presentationParts(widgets);
    expect(parts).toHaveLength(2);
    expect(parts.every(p => p.kind === 'atomic')).toBe(true);
  });
});
