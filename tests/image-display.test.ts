import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('图片与视频原图画质、全宽等比及单双击分离约束', () => {
  const root = resolve(__dirname, '..');
  const editorSource = readFileSync(resolve(root, 'src/components/Editor.tsx'), 'utf8');
  const videoExtSource = readFileSync(resolve(root, 'src/components/VideoExtension.ts'), 'utf8');
  const mediaSource = readFileSync(resolve(root, 'src/components/Media.tsx'), 'utf8');
  const nodesCss = readFileSync(resolve(root, 'src/styles-nodes.css'), 'utf8');

  it('Markdown 编辑器与阅读态图片组件均请求原图（thumbnail = false），不使用压缩缩略图', () => {
    expect(editorSource).toContain('assetUrl(assetId,false)');
    expect(editorSource).not.toContain('assetUrl(String(node.attrs.assetId),true)');
    expect(editorSource).not.toContain('assetUrl(assetId,true)');
    expect(mediaSource).toContain('assetUrl(id,false)');
    expect(mediaSource).toContain('useImageResource(id,false)');
  });

  it('编辑器与正文图片均按容器 100% 宽度同比例自适应高度，无 250px/500px 高度压缩与灰底留边', () => {
    expect(nodesCss).not.toContain('max-height:250px');
    expect(nodesCss).toContain('.editor-asset img{display:block;width:100%;max-width:100%;height:auto;border-radius:6px}');
    expect(nodesCss).not.toMatch(/\.editor-asset\{[^}]*background:/);
    expect(nodesCss).toContain('.asset-image{width:100%;height:auto;max-width:100%;display:block}');
    expect(nodesCss).toContain('.media-card-body>.asset-image{width:100%;height:auto;display:block;border-radius:0 0 11px 11px;cursor:pointer}');
  });

  it('图片与视频统一采用单击选中（支持 Delete/Backspace 删除）、双击放大或展开播放', () => {
    // Editor image: single-click creates NodeSelection, double-click opens preview
    expect(editorSource).toContain('NodeSelection.create(editor.state.doc,pos)');
    expect(editorSource).toContain('dom.ondblclick=');
    expect(editorSource).not.toContain('img.onclick=img.ondblclick');

    // Editor video: single-click selects node via shield, double-click expands & plays
    expect(videoExtSource).toContain('NodeSelection.create(editor.state.doc,pos)');
    expect(videoExtSource).toContain('shield.onclick=');
    expect(videoExtSource).toContain('shield.ondblclick=');

    // Reading mode & canvas nodes: default openOnSingleClick=false and video cover plays onDoubleClick
    expect(mediaSource).toContain('openOnSingleClick=false');
    expect(mediaSource).toContain('onDoubleClick={event=>{event.stopPropagation();selectEnclosingNode(event);beginPlayback();}}');
  });
});
