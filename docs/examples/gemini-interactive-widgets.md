# Gemini 风格交互式论文笔记复刻示例（MTP 级联投机解码与双塔架构）

> [!TIP] 使用方法
> 全选复制本文件内容（`Cmd + A` → `Cmd + C`），在轻图任意 **MD 内容卡片**（或点击卡片右上角进入 **Markdown 全页编辑 → 源码 / 即时编辑**）中直接粘贴（`Cmd + V`），即可在导图卡片内直接点击切换 `T0~T5` 轮次、悬停检视 18 个动作 Token 物理含义，以及切换 15 个 `mtp.*` 张量与级联数据流高亮。

## 一、MTP 多轮级联草拟与 4 槽位并行校验模拟器

```html-widget
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  :root {
    --bg: #0c0e12;
    --panel: #15181e;
    --panel-2: #1b1f27;
    --border: #282e3a;
    --ink: #eceff4;
    --muted: #8b95a7;
    --indigo-bg: #1c2c64;
    --indigo-border: #6488ea;
    --emerald-bg: #0a3629;
    --emerald-border: #28b47e;
    --red-bg: #3d1820;
    --red-border: #e55365;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  body {
    background: var(--bg);
    color: var(--ink);
    padding: 14px;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  .wrap { display: flex; flex-direction: column; gap: 14px; max-width: 960px; margin: 0 auto; }
  .topbar, .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 14px 18px;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  }
  .tabs { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .tab {
    background: transparent; color: #c9d1d9; border: 1px solid transparent;
    border-radius: 999px; padding: 6px 14px; font-size: 13px; font-weight: 600; cursor: pointer;
    transition: all .15s;
  }
  .tab:hover { background: #212631; }
  .tab.active {
    background: var(--indigo-bg); border-color: var(--indigo-border); color: #fff;
  }
  .nav-btns { display: flex; gap: 8px; }
  .btn {
    border-radius: 999px; padding: 7px 18px; font-size: 13px; font-weight: 600; cursor: pointer;
    border: 1px solid var(--border); background: #1e222b; color: #cbd5e1; transition: all .15s;
  }
  .btn:hover:not(:disabled) { background: #29303d; color: #fff; }
  .btn:disabled { opacity: .38; cursor: default; }
  .btn.primary { background: #1e40af; border-color: #3b82f6; color: #fff; }
  .btn.primary:hover:not(:disabled) { background: #2563eb; }

  .stage-head {
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    padding-bottom: 14px; border-bottom: 1px solid #222733; margin-bottom: 16px;
  }
  .stage-head h2 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: .2px; }
  .pill-stat {
    font-size: 12px; color: #b9c2d0; background: #202530; border: 1px solid #2f3746;
    padding: 3px 10px; border-radius: 8px; font-family: var(--mono);
  }
  .speedup { margin-left: auto; font-size: 13px; color: var(--muted); font-style: italic; }

  .towers {
    display: grid; grid-template-columns: 1fr 64px 1fr; align-items: center; gap: 6px;
  }
  @media (max-width: 680px) {
    .towers { grid-template-columns: 1fr; gap: 14px; }
    .bridge-col { transform: rotate(90deg); margin: 4px auto; }
  }
  .col-title {
    text-align: center; font-size: 12.5px; color: var(--muted); font-style: italic; margin-bottom: 10px;
  }
  .reset-banner {
    background: var(--indigo-bg); border: 1.5px solid var(--indigo-border);
    border-radius: 999px; padding: 9px 14px; text-align: center;
    font-family: var(--mono); font-size: 12.5px; color: #eff6ff; font-weight: 600;
  }
  .down-arrow {
    text-align: center; color: #7c879b; font-size: 13px; line-height: 1.1; margin: 4px 0;
    font-family: var(--mono);
  }
  .draft-box {
    background: #101318; border: 1px solid #242a35; border-radius: 14px;
    padding: 10px 14px; display: flex; align-items: center; gap: 12px;
  }
  .draft-idx { font-family: var(--mono); font-size: 12.5px; color: var(--muted); width: 22px; }
  .draft-body { font-family: var(--mono); font-size: 12.5px; line-height: 1.5; }
  .draft-in { color: #9aa5b6; }
  .draft-out { color: #f1f5f9; font-weight: 600; }

  .bridge-col {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  }
  .bridge-tag {
    font-size: 11px; color: #cbd5e1; background: #202530; border: 1px solid #323a49;
    padding: 2px 7px; border-radius: 6px; white-space: nowrap;
  }
  .bridge-dots { font-family: var(--mono); color: #94a3b8; font-size: 13px; letter-spacing: 1px; }

  .slots { display: flex; flex-direction: column; gap: 9px; }
  .slot {
    border-radius: 14px; padding: 10px 15px; display: flex; align-items: center; justify-content: space-between;
    gap: 10px; border: 1.5px solid #2a313f; background: #11151c; transition: all .2s;
  }
  .slot.hit { background: var(--emerald-bg); border-color: var(--emerald-border); }
  .slot.bonus { background: var(--indigo-bg); border-color: var(--indigo-border); }
  .slot.fix { background: var(--red-bg); border-color: var(--red-border); }
  .slot.drop { opacity: .42; border-style: dashed; }
  .slot-meta { font-family: var(--mono); font-size: 12px; color: #a7b4c6; margin-bottom: 3px; }
  .slot-out { font-family: var(--mono); font-size: 13.5px; font-weight: 600; color: #f8fafc; }
  .slot-badge {
    font-size: 11.5px; font-weight: 700; padding: 4px 11px; border-radius: 999px;
    background: rgba(15, 23, 42, 0.55); white-space: nowrap;
  }
  .slot.hit .slot-badge { color: #34d399; }
  .slot.bonus .slot-badge { color: #93c5fd; }
  .slot.fix .slot-badge { color: #fda4af; }
  .slot.drop .slot-badge { color: #94a3b8; }

  .handoff-bar {
    margin-top: 14px; background: #101318; border: 1px solid #232936; border-radius: 999px;
    padding: 8px 16px; text-align: center; font-family: var(--mono); font-size: 12px; color: #cbd5e1;
  }
  .summary-box {
    margin-top: 12px; background: #11141a; border: 1px solid #222834; border-radius: 12px;
    padding: 12px 16px; font-size: 13.5px; line-height: 1.65; color: #e5e9f0;
  }
  .summary-sub { margin-top: 4px; font-size: 12px; color: var(--muted); font-family: var(--mono); }

  .tok-head {
    display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .tok-head strong { font-size: 14.5px; }
  .legend { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .leg-dot {
    display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px;
  }
  .tok-grid {
    display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 7px;
  }
  @media (max-width: 680px) { .tok-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
  .tok {
    border-radius: 10px; padding: 8px 4px; text-align: center; font-family: var(--mono);
    border: 1.5px solid #242a35; background: #11141a; cursor: pointer; transition: transform .1s, border-color .15s;
  }
  .tok:hover { transform: translateY(-1px); border-color: #64748b; }
  .tok.active-inspect { box-shadow: 0 0 0 2px #60a5fa; }
  .tok .idx { display: block; font-size: 10.5px; color: #7c8698; margin-bottom: 3px; }
  .tok .val { display: block; font-size: 12px; font-weight: 600; color: #dce3ec; }
  .tok.prev { background: #171b23; border-color: #4b5563; }
  .tok.curr { background: var(--emerald-bg); border-color: var(--emerald-border); }
  .tok.curr .val { color: #6ee7b7; }
  .tok.fixed { background: var(--red-bg); border-color: var(--red-border); }
  .tok.fixed .val { color: #fda4af; }
  .tok.pending { opacity: .38; }

  .inspect-bar {
    margin-top: 12px; background: #101318; border: 1px solid #232936; border-radius: 10px;
    padding: 9px 14px; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    font-size: 12.5px; color: #cbd5e1;
  }
  .inspect-id { font-family: var(--mono); color: #94a3b8; white-space: nowrap; }
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="tabs" id="tabs"></div>
    <div class="nav-btns">
      <button class="btn" id="prevBtn">上一步</button>
      <button class="btn primary" id="nextBtn">下一步</button>
    </div>
  </div>

  <div class="card">
    <div class="stage-head">
      <h2 id="roundTitle"></h2>
      <span class="pill-stat" id="progressStat"></span>
      <span class="speedup" id="speedupStat"></span>
    </div>
    <div class="towers">
      <div>
        <div class="col-title">右塔 1 层 MTP · 级联草拟</div>
        <div class="reset-banner" id="resetBanner"></div>
        <div id="draftList"></div>
      </div>
      <div class="bridge-col">
        <span class="bridge-tag" id="bridgeTag">3词草稿</span>
        <span class="bridge-dots">·······&gt;</span>
      </div>
      <div>
        <div class="col-title">左塔 32 层主干 · 4 槽位并行校验</div>
        <div class="slots" id="slotList"></div>
      </div>
    </div>
    <div class="handoff-bar" id="handoffBar"></div>
    <div class="summary-box">
      <div id="summaryText"></div>
      <div class="summary-sub" id="summarySub"></div>
    </div>
  </div>

  <div class="card">
    <div class="tok-head">
      <strong>动作 Token 序列（悬停或点击查看物理含义）</strong>
      <div class="legend">
        <span><i class="leg-dot" style="border:1.5px solid #6b7280;background:#171b23"></i>先前已确认</span>
        <span><i class="leg-dot" style="border:1.5px solid #28b47e;background:#0a3629"></i>本步新确认</span>
        <span><i class="leg-dot" style="border:1.5px solid #e55365;background:#3d1820"></i>本步纠偏</span>
        <span><i class="leg-dot" style="border:1.5px solid #282e3a;background:#11141a;opacity:.5"></i>待生成</span>
      </div>
    </div>
    <div class="tok-grid" id="tokenGrid"></div>
    <div class="inspect-bar">
      <span id="inspectDesc"></span>
      <span class="inspect-id" id="inspectCode"></span>
    </div>
  </div>
</div>

<script>
const TOKENS = [
  { t: 'ACT_S', desc: '动作序列起始标记（Action Start，触发控制帧解码）' },
  { t: 'minus', desc: '鼠标 X 轴向左移动（负方向符号 Δx < 0）' },
  { t: 'twenty', desc: '鼠标 X 轴相对位移幅值：20 像素（Δx = -20）' },
  { t: 'zero', desc: '鼠标 Y 轴相对位移符号位：零偏移' },
  { t: 'zero', desc: '鼠标 Y 轴相对位移幅值：0 像素（Δy = 0）' },
  { t: 'SEP', desc: '模态槽位分隔符：鼠标位移 → 滚轮通道' },
  { t: '-', desc: '滚轮通道空动作（本帧无滚轮滚动）' },
  { t: 'SEP', desc: '模态槽位分隔符：滚轮通道 → 键盘按键槽 1' },
  { t: '-', desc: '键盘槽 1 空置（当前未按下方向/移动键）' },
  { t: 'SEP', desc: '模态槽位分隔符：键盘按键槽 1 → 键盘按键槽 2' },
  { t: '-', desc: '键盘槽 2 空置（无辅助功能键触发）' },
  { t: 'SEP', desc: '模态槽位分隔符：键盘按键槽 2 → 技能快捷键槽' },
  { t: '-', desc: '技能快捷键槽空置' },
  { t: 'SEP', desc: '模态槽位分隔符：快捷键槽 → 视角姿态槽' },
  { t: '-', desc: '视角姿态槽保持当前锁定状态' },
  { t: 'SEP', desc: '模态槽位分隔符：进入鼠标点击动作通道' },
  { t: 'LMB', desc: '鼠标左键按下（Left Mouse Button 点击触发）' },
  { t: 'ACT_E', desc: '动作序列结束标记（Action End，提交本帧控制指令）' }
];

const ROUNDS = [
  {
    id: 'T0',
    title: 'T0 · 初始引导：左塔生成动作起点 +1 词',
    confirmed: 1,
    speedup: '基准 1.0x',
    reset: '上下文就绪: 视觉帧特征 → H0',
    bridge: '初始化',
    drafts: [
      { idx: 'd1', input: '(Context)', out: '等待首词 ACT_S 触发右塔' }
    ],
    slots: [
      { meta: '槽1 · 视觉观测上下文', out: '左塔输出 → ACT_S', kind: 'bonus', badge: '首词生成' }
    ],
    handoff: '本步交接: H0 + ACT_S（激活右塔 1 层 MTP 开始 3 词级联草拟）',
    summary: '左塔 32 层主干处理多模态观测帧，产权威隐藏态 H0 与起始词 ACT_S，作为下一轮 MTP 级联草拟的锚点。',
    sub: '权威态交接: H0（首轮预热完成）',
    prevEnd: -1, currRange: [0, 0], fixIdx: -1, defaultInspect: 0
  },
  {
    id: 'T1',
    title: 'T1 · 第 1 轮：3 猜全中 +4 词',
    confirmed: 5,
    speedup: '加速比 2.5x',
    reset: '起点重置: H0 + ACTION_START',
    bridge: '3词草稿',
    drafts: [
      { idx: 'd1', input: '(H0, ACTION_START)', out: '→ minus [h1]' },
      { idx: 'd2', input: '(h1, minus)', out: '→ twenty [h2]' },
      { idx: 'd3', input: '(h2, twenty)', out: '→ zero [h3]' }
    ],
    slots: [
      { meta: '槽1 · 输入 ACTION_START', out: '左塔输出 → minus', kind: 'hit', badge: '命中' },
      { meta: '槽2 · 输入 minus', out: '左塔输出 → twenty', kind: 'hit', badge: '命中' },
      { meta: '槽3 · 输入 twenty', out: '左塔输出 → zero', kind: 'hit', badge: '命中' },
      { meta: '槽4 · 输入 zero', out: '左塔输出 → zero', kind: 'bonus', badge: '白赚 +1' }
    ],
    handoff: '本步交接: H1 (槽位 4 交出，下轮彻底重置右塔 h3)',
    summary: '右塔 1 层 MTP 从 H0 级联草拟 3 词；左塔 32 层单次并行校验 4 槽位，前 3 槽全中并从槽位 4 白赚 1 词 (zero)，单轮推进 4 词。',
    sub: '权威态交接: H1 (槽位 4 交出，下轮彻底重置右塔 h3)',
    prevEnd: 0, currRange: [1, 4], fixIdx: -1, defaultInspect: 1
  },
  {
    id: 'T2',
    title: 'T2 · 第 2 轮：槽 2 纠偏截断 +2 词',
    confirmed: 7,
    speedup: '加速比 2.3x',
    reset: '起点重置: H1 + zero',
    bridge: '3词草稿',
    drafts: [
      { idx: 'd1', input: '(H1, zero)', out: '→ SEP [h1]' },
      { idx: 'd2', input: '(h1, SEP)', out: '→ wheel_up [h2]' },
      { idx: 'd3', input: '(h2, wheel_up)', out: '→ SEP [h3]' }
    ],
    slots: [
      { meta: '槽1 · 输入 zero', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽2 · 输入 SEP (草稿 wheel_up)', out: '左塔纠偏 → -', kind: 'fix', badge: '本步纠偏' },
      { meta: '槽3 · 输入 wheel_up', out: '草稿前缀失效，已丢弃', kind: 'drop', badge: '截断' },
      { meta: '槽4 · 输入 SEP', out: '草稿前缀失效，已丢弃', kind: 'drop', badge: '截断' }
    ],
    handoff: '本步交接: H2 (由槽位 2 权威态交出，丢弃偏移草稿 h2/h3)',
    summary: '右塔第 2 猜误判为滚轮上滑 (wheel_up)；左塔单次前向在槽位 2 直接无损纠偏为“-”并截断后续草稿，保证分布与纯自回归 100% 一致。',
    sub: '权威态交接: H2 (槽位 2 纠偏交出，零质量损失)',
    prevEnd: 4, currRange: [5, 5], fixIdx: 6, defaultInspect: 6
  },
  {
    id: 'T3',
    title: 'T3 · 第 3 轮：3 猜全中 +4 词',
    confirmed: 11,
    speedup: '加速比 2.8x',
    reset: '起点重置: H2 + "-"',
    bridge: '3词草稿',
    drafts: [
      { idx: 'd1', input: '(H2, "-")', out: '→ SEP [h1]' },
      { idx: 'd2', input: '(h1, SEP)', out: '→ - [h2]' },
      { idx: 'd3', input: '(h2, "-")', out: '→ SEP [h3]' }
    ],
    slots: [
      { meta: '槽1 · 输入 "-"', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽2 · 输入 SEP', out: '左塔输出 → -', kind: 'hit', badge: '命中' },
      { meta: '槽3 · 输入 "-"', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽4 · 输入 SEP', out: '左塔输出 → -', kind: 'bonus', badge: '白赚 +1' }
    ],
    handoff: '本步交接: H3 (槽位 4 交出，快速掠过空闲键盘结构槽)',
    summary: '结构化稀疏动作槽（SEP 与空置“-”）具有极高确定性，1 层 MTP 轻松 3 连中并白赚第 4 词，单次主干前向横跨 4 个结构 Token。',
    sub: '权威态交接: H3 (槽位 4 交出)',
    prevEnd: 6, currRange: [7, 10], fixIdx: -1, defaultInspect: 7
  },
  {
    id: 'T4',
    title: 'T4 · 第 4 轮：3 猜全中 +4 词',
    confirmed: 15,
    speedup: '加速比 3.0x',
    reset: '起点重置: H3 + "-"',
    bridge: '3词草稿',
    drafts: [
      { idx: 'd1', input: '(H3, "-")', out: '→ SEP [h1]' },
      { idx: 'd2', input: '(h1, SEP)', out: '→ - [h2]' },
      { idx: 'd3', input: '(h2, "-")', out: '→ SEP [h3]' }
    ],
    slots: [
      { meta: '槽1 · 输入 "-"', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽2 · 输入 SEP', out: '左塔输出 → -', kind: 'hit', badge: '命中' },
      { meta: '槽3 · 输入 "-"', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽4 · 输入 SEP', out: '左塔输出 → -', kind: 'bonus', badge: '白赚 +1' }
    ],
    handoff: '本步交接: H4 (槽位 4 交出，抵达鼠标按键通道入口)',
    summary: '继续保持 4 词满速推进，累计仅用 5 次 32 层主干前向便已完成 15 个动作 Token 确认。',
    sub: '权威态交接: H4 (槽位 4 交出)',
    prevEnd: 10, currRange: [11, 14], fixIdx: -1, defaultInspect: 14
  },
  {
    id: 'T5',
    title: 'T5 · 第 5 轮：收尾命中 LMB + ACT_E（全序列完成）',
    confirmed: 18,
    speedup: '全程加速比 3.0x',
    reset: '起点重置: H4 + "-"',
    bridge: '3词草稿',
    drafts: [
      { idx: 'd1', input: '(H4, "-")', out: '→ SEP [h1]' },
      { idx: 'd2', input: '(h1, SEP)', out: '→ LMB [h2]' },
      { idx: 'd3', input: '(h2, LMB)', out: '→ ACT_E [h3]' }
    ],
    slots: [
      { meta: '槽1 · 输入 "-"', out: '左塔输出 → SEP', kind: 'hit', badge: '命中' },
      { meta: '槽2 · 输入 SEP', out: '左塔输出 → LMB', kind: 'hit', badge: '命中' },
      { meta: '槽3 · 输入 LMB', out: '左塔输出 → ACT_E', kind: 'hit', badge: '命中 (帧结束)' }
    ],
    handoff: '解码完成: 18 个动作 Token 仅耗费 6 次主干前向（传统自回归需 18 次）',
    summary: '右塔精准预测出鼠标左键点击 (LMB) 与结束符 (ACT_E)，左塔一次性并行确认收尾，整帧控制延迟降低 67%。',
    sub: '帧指令提交: Δx=-20, Δy=0, click=LMB',
    prevEnd: 14, currRange: [15, 17], fixIdx: -1, defaultInspect: 16
  }
];

let step = 1; // 默认展示 T1（与截图一致）
let inspectIdx = 1;

function setInspect(i) {
  inspectIdx = i;
  document.getElementById('inspectDesc').textContent = TOKENS[i].desc;
  document.getElementById('inspectCode').textContent = '#' + i + ' · ' + TOKENS[i].t;
  document.querySelectorAll('.tok').forEach((el, idx) => {
    el.classList.toggle('active-inspect', idx === i);
  });
}

function render() {
  const r = ROUNDS[step];
  const tabsEl = document.getElementById('tabs');
  tabsEl.innerHTML = '';
  ROUNDS.forEach((item, idx) => {
    const b = document.createElement('button');
    b.className = 'tab' + (idx === step ? ' active' : '');
    b.textContent = item.id;
    b.onclick = () => { step = idx; inspectIdx = ROUNDS[idx].defaultInspect; render(); };
    tabsEl.appendChild(b);
  });

  document.getElementById('prevBtn').disabled = step === 0;
  document.getElementById('nextBtn').disabled = step === ROUNDS.length - 1;
  document.getElementById('roundTitle').textContent = r.title;
  document.getElementById('progressStat').textContent = '累计确认 ' + r.confirmed + ' / ' + TOKENS.length;
  document.getElementById('speedupStat').textContent = r.speedup;
  document.getElementById('resetBanner').textContent = r.reset;
  document.getElementById('bridgeTag').textContent = r.bridge;

  const draftList = document.getElementById('draftList');
  draftList.innerHTML = r.drafts.map(d =>
    '<div class="down-arrow">↓</div>' +
    '<div class="draft-box"><span class="draft-idx">' + d.idx + '</span>' +
    '<div class="draft-body"><div class="draft-in">' + d.input + '</div><div class="draft-out">' + d.out + '</div></div></div>'
  ).join('');

  const slotList = document.getElementById('slotList');
  slotList.innerHTML = r.slots.map(s =>
    '<div class="slot ' + s.kind + '">' +
    '<div><div class="slot-meta">' + s.meta + '</div><div class="slot-out">' + s.out + '</div></div>' +
    '<span class="slot-badge">' + s.badge + '</span></div>'
  ).join('');

  document.getElementById('handoffBar').textContent = r.handoff;
  document.getElementById('summaryText').textContent = r.summary;
  document.getElementById('summarySub').textContent = r.sub;

  const grid = document.getElementById('tokenGrid');
  grid.innerHTML = '';
  TOKENS.forEach((tk, i) => {
    let cls = 'tok ';
    if (i === r.fixIdx) cls += 'fixed';
    else if (i >= r.currRange[0] && i <= r.currRange[1]) cls += 'curr';
    else if (i <= r.prevEnd) cls += 'prev';
    else cls += 'pending';
    const cell = document.createElement('div');
    cell.className = cls;
    cell.innerHTML = '<span class="idx">' + i + '</span><span class="val">' + tk.t + '</span>';
    cell.onmouseenter = () => setInspect(i);
    cell.onclick = () => setInspect(i);
    grid.appendChild(cell);
  });

  setInspect(inspectIdx);
}

document.getElementById('prevBtn').onclick = () => { if (step > 0) { step--; inspectIdx = ROUNDS[step].defaultInspect; render(); } };
document.getElementById('nextBtn').onclick = () => { if (step < ROUNDS.length - 1) { step++; inspectIdx = ROUNDS[step].defaultInspect; render(); } };
window.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' && step > 0) { step--; inspectIdx = ROUNDS[step].defaultInspect; render(); }
  if (e.key === 'ArrowRight' && step < ROUNDS.length - 1) { step++; inspectIdx = ROUNDS[step].defaultInspect; render(); }
});
render();
</script>
</body>
</html>
```

## 二、9B 混合主干塔（32 层）+ 1 层内置 MTP 预测头 交互架构图

```html-widget
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  :root {
    --bg: #0c0e12;
    --card: #15181e;
    --border: #2a303c;
    --ink: #eceff4;
    --muted: #8b95a7;
    --mtp-bg: #1c2c64;
    --mtp-border: #6d92f4;
    --cyan: #67b8f7;
    --purple: #d8b4fe;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  body {
    background: var(--bg); color: var(--ink); padding: 14px;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  .wrap { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
  .mode-card, .stage-card {
    background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 14px 18px;
  }
  .modes { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .mode-btn {
    border-radius: 999px; padding: 7px 16px; font-size: 13px; font-weight: 600;
    border: 1px solid #323948; background: #1a1e26; color: #cbd5e1; cursor: pointer; transition: all .15s;
  }
  .mode-btn:hover { background: #242a35; color: #fff; }
  .mode-btn.active { background: var(--mtp-bg); border-color: var(--mtp-border); color: #fff; }
  .sub-hint { font-size: 12.5px; color: var(--muted); font-style: italic; }

  .arch-grid {
    display: grid; grid-template-columns: 1fr 74px 1.15fr 68px; gap: 6px; align-items: stretch;
    position: relative;
  }
  @media (max-width: 720px) {
    .arch-grid { grid-template-columns: 1fr; }
    .mid-flow, .right-loop { display: none; }
  }
  .col-head { text-align: center; margin-bottom: 14px; }
  .col-head h3 { margin: 0 0 4px; font-size: 15.5px; font-weight: 700; }
  .col-head p { margin: 0; font-size: 12px; color: var(--muted); font-style: italic; font-family: var(--mono); }

  .tower { display: flex; flex-direction: column; justify-content: space-between; gap: 10px; }
  .mod {
    position: relative; border-radius: 18px; padding: 12px 15px; text-align: center;
    background: #1d2129; border: 1.5px solid #3a4252; cursor: pointer; transition: all .18s;
  }
  .mod:hover { border-color: #7c8aa1; transform: translateY(-1px); }
  .mod.selected { box-shadow: 0 0 0 2.5px #38bdf8; }
  .mod .title { font-size: 13.5px; font-weight: 650; color: #e6edf3; }
  .mod .desc { font-size: 11.5px; color: #9aa5b6; font-family: var(--mono); margin-top: 4px; font-style: italic; }

  .group-box {
    border: 1.5px dashed #475164; border-radius: 16px; padding: 12px;
    display: flex; flex-direction: column; gap: 10px; background: rgba(16, 19, 25, 0.55);
  }
  .group-label { font-size: 12px; color: #9aa5b6; font-family: var(--mono); font-style: italic; }

  .split-norm { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .split-norm > div:first-child { border-right: 1px solid rgba(148, 163, 184, 0.25); padding-right: 6px; }

  .badge-count {
    display: none; position: absolute; top: -9px; right: 10px;
    background: #243b82; border: 1.5px solid #7da0fa; color: #fff;
    font-family: var(--mono); font-size: 11px; font-weight: 700;
    padding: 1px 9px; border-radius: 999px; box-shadow: 0 2px 6px rgba(0,0,0,.45);
  }
  .mode-tensors .mod.is-mtp {
    background: var(--mtp-bg); border-color: var(--mtp-border);
  }
  .mode-tensors .mod.is-mtp .title { color: #fff; }
  .mode-tensors .mod.is-mtp .desc { color: #c7d8ff; }
  .mode-tensors .mod.is-mtp .badge-count { display: inline-block; }
  .mode-tensors .tower-left .mod { opacity: .68; }

  .mode-cascade .mod.is-cascade {
    border-color: #c084fc; box-shadow: 0 0 14px rgba(192, 132, 252, 0.22);
  }
  .mode-cascade .mod.is-handoff {
    border-color: #38bdf8; box-shadow: 0 0 14px rgba(56, 189, 248, 0.22);
  }

  .up-arrow { text-align: center; color: #8b95a7; font-family: var(--mono); font-size: 12px; line-height: 1; }
  .mid-flow, .right-loop { position: relative; }
  .mid-flow svg, .right-loop svg { width: 100%; height: 100%; overflow: visible; }

  .detail-drawer {
    margin-top: 14px; background: #101319; border: 1px solid #262d3a; border-radius: 12px;
    padding: 12px 16px; display: flex; flex-direction: column; gap: 6px;
  }
  .detail-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .detail-top strong { font-size: 14px; color: #93c5fd; }
  .detail-top code {
    font-family: var(--mono); font-size: 11.5px; background: #1a202c; border: 1px solid #2d3748;
    padding: 2px 8px; border-radius: 6px; color: #e2e8f0;
  }
  .detail-body { font-size: 13px; color: #cbd5e1; line-height: 1.6; }
  .tensor-list {
    display: flex; gap: 6px; flex-wrap: wrap; margin-top: 2px;
  }
  .tensor-chip {
    font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 5px;
    background: #1c284c; border: 1px solid #4764b5; color: #dbeafe;
  }
</style>
</head>
<body>
<div class="wrap mode-tensors" id="rootWrap">
  <div class="mode-card">
    <div class="modes">
      <button class="mode-btn" data-mode="overview">论文结构全貌</button>
      <button class="mode-btn active" data-mode="tensors">标出 15 个 mtp.* 张量</button>
      <button class="mode-btn" data-mode="cascade">追踪 Post-Norm 跨列与 ×3 级联</button>
    </div>
    <div class="sub-hint">点击任意模块查看具体权重张量名称、维度与前向计算职责</div>
  </div>

  <div class="stage-card">
    <div class="arch-grid">
      <!-- 左塔 -->
      <div class="tower tower-left">
        <div class="col-head">
          <h3>左侧: 9B 混合主干塔 (32 层)</h3>
          <p>自底向上前向计算 · d=4096</p>
        </div>

        <div class="mod is-handoff" data-key="left_head">
          <div class="title">LM Head (共享) + Softmax</div>
          <div class="desc">248,320 词表 → 确认词 t₁</div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod is-handoff" data-key="left_norm">
          <div class="title">Final RMSNorm (model.norm)</div>
          <div class="desc">输出 Post-Norm 隐藏态 h₀</div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="group-box">
          <div class="group-label">8× 堆叠 = 32 层</div>
          <div class="mod" data-key="left_attn">
            <div class="title">1× (Gated Attention → FFN)</div>
            <div class="desc">8 层全注意力 · 16Q / 4KV</div>
          </div>
          <div class="mod" data-key="left_deltanet">
            <div class="title">3× (Gated DeltaNet → FFN)</div>
            <div class="desc">24 层线性注意力 · 恒定显存</div>
          </div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod" data-key="left_embed">
          <div class="title">Token Embedding (共享)</div>
          <div class="desc">248,320 词表 → d=4096</div>
        </div>
      </div>

      <!-- 中间跨塔连线 (t1 & h0) -->
      <div class="mid-flow">
        <svg viewBox="0 0 74 520" preserveAspectRatio="none">
          <line x1="2" y1="88" x2="70" y2="66" stroke="#7c8798" stroke-width="1.4" stroke-dasharray="4 4" />
          <path d="M 4 105 L 24 105 L 24 475 L 68 475" fill="none" stroke="#67b8f7" stroke-width="2" />
          <polyline points="62,470 69,475 62,480" fill="none" stroke="#67b8f7" stroke-width="2" />
          <rect x="12" y="340" width="24" height="20" rx="5" fill="#0c0e12" />
          <text x="24" y="354" text-anchor="middle" fill="#e2e8f0" font-size="11" font-family="monospace">t₁</text>

          <path d="M 4 195 L 46 195 L 46 420 L 68 420" fill="none" stroke="#67b8f7" stroke-width="2" />
          <polyline points="62,415 69,420 62,425" fill="none" stroke="#67b8f7" stroke-width="2" />
          <rect x="33" y="290" width="26" height="20" rx="5" fill="#0c0e12" />
          <text x="46" y="304" text-anchor="middle" fill="#e2e8f0" font-size="11" font-family="monospace">h₀</text>

          <line x1="4" y1="496" x2="68" y2="496" stroke="#7c8798" stroke-width="1.4" stroke-dasharray="4 4" />
          <text x="37" y="513" text-anchor="middle" fill="#8b95a7" font-size="10">共享权重</text>
        </svg>
      </div>

      <!-- 右塔 -->
      <div class="tower tower-right">
        <div class="col-head">
          <h3>右侧: 1 层内置 MTP 预测头</h3>
          <p>Post-Norm 插件 · 15 个 mtp.* 张量</p>
        </div>

        <div class="mod is-cascade" data-key="mtp_sash">
          <div class="title">Shared LM Head (SASH)</div>
          <div class="desc">动作 4K / 思考 64K → 草稿 dₖ</div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod is-mtp is-cascade" data-key="mtp_norm">
          <span class="badge-count">1</span>
          <div class="title">Output RMSNorm (mtp.norm)</div>
          <div class="desc">输出 Post-Norm 隐藏态 hₖ</div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="group-box">
          <div class="group-label">mtp.layers.0 (1 层 · 11 张量)</div>
          <div class="mod is-mtp is-cascade" data-key="mtp_mlp">
            <span class="badge-count">4</span>
            <div class="title">SwiGLU Feed Forward + Add</div>
            <div class="desc">Pre-Norm · 4096→12288→4096</div>
          </div>
          <div class="up-arrow">↑</div>
          <div class="mod is-mtp is-cascade" data-key="mtp_attn">
            <span class="badge-count">7</span>
            <div class="title">GQA Self-Attention + Add</div>
            <div class="desc">Pre-Norm · QK-Norm · RoPE</div>
          </div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod is-mtp is-cascade" data-key="mtp_fc">
          <span class="badge-count">1</span>
          <div class="title">Concat [2d] → Linear (mtp.fc)</div>
          <div class="desc">8192 → 4096 线性压缩融合</div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod is-mtp is-handoff is-cascade" data-key="mtp_prenorm">
          <span class="badge-count">2</span>
          <div class="split-norm">
            <div>
              <div class="title">RMSNorm (h)</div>
              <div class="desc">pre_fc_hidden</div>
            </div>
            <div>
              <div class="title">RMSNorm (e)</div>
              <div class="desc">pre_fc_embed</div>
            </div>
          </div>
        </div>
        <div class="up-arrow">↑</div>

        <div class="mod is-handoff is-cascade" data-key="mtp_embed">
          <div class="title">Shared Embedding (复用左塔)</div>
          <div class="desc">查 t₁ 或 d_(k-1) → eₖ</div>
        </div>
      </div>

      <!-- 右侧级联闭环箭头 (hk & dk) -->
      <div class="right-loop">
        <svg viewBox="0 0 68 520" preserveAspectRatio="none">
          <path d="M 2 142 L 24 142 L 24 420 L 4 420" fill="none" stroke="#d8b4fe" stroke-width="1.9" />
          <polyline points="10,415 3,420 10,425" fill="none" stroke="#d8b4fe" stroke-width="1.9" />
          <rect x="11" y="268" width="26" height="20" rx="5" fill="#0c0e12" />
          <text x="24" y="282" text-anchor="middle" fill="#f3e8ff" font-size="11" font-family="monospace">hₖ</text>

          <path d="M 2 74 L 50 74 L 50 482 L 4 482" fill="none" stroke="#d8b4fe" stroke-width="1.9" />
          <polyline points="10,477 3,482 10,487" fill="none" stroke="#d8b4fe" stroke-width="1.9" />
          <rect x="37" y="294" width="26" height="20" rx="5" fill="#0c0e12" />
          <text x="50" y="308" text-anchor="middle" fill="#f3e8ff" font-size="11" font-family="monospace">dₖ</text>
          <text x="36" y="388" fill="#9aa5b6" font-size="10" writing-mode="tb">×3 级联草拟 (d₁, d₂, d₃)</text>
        </svg>
      </div>
    </div>

    <div class="detail-drawer" id="detailDrawer">
      <div class="detail-top">
        <strong id="detailTitle"></strong>
        <code id="detailShape"></code>
      </div>
      <div class="detail-body" id="detailBody"></div>
      <div class="tensor-list" id="detailTensors"></div>
    </div>
  </div>
</div>

<script>
const MODULES = {
  mtp_prenorm: {
    title: '双路输入归一化 (2 个 mtp.* 张量)',
    shape: '2 × [4096]',
    body: '分别对左塔交出的 Post-Norm 权威隐藏态 h₀（或上一级联步的 hₖ）与新词嵌入 eₖ 独立做 RMSNorm，消除跨源幅值尺度差异后再拼接。',
    tensors: ['mtp.pre_fc_norm_hidden.weight', 'mtp.pre_fc_norm_embed.weight']
  },
  mtp_fc: {
    title: '特征拼接线性投影 mtp.fc (1 个 mtp.* 张量)',
    shape: '[4096, 8192] (无 bias)',
    body: '将归一化后的隐藏态 [d] 与词嵌入 [d] 沿特征维拼接为 [2d=8192]，经单层线性变换压缩回 d=4096 送入 MTP Transformer 层。',
    tensors: ['mtp.fc.weight']
  },
  mtp_attn: {
    title: 'GQA 自注意力子层 + QK-Norm (7 个 mtp.* 张量)',
    shape: 'Q:[4096,4096] · K/V:[1024,4096] · O:[4096,4096]',
    body: '含输入 Pre-Norm、Q/K/V/O 四个投影矩阵以及 Q-Norm / K-Norm 两个头内 RMSNorm 权重（共 1 + 4 + 2 = 7 个张量），复用 RoPE 位置编码。',
    tensors: [
      'mtp.layers.0.input_layernorm.weight',
      'mtp.layers.0.self_attn.q_proj.weight',
      'mtp.layers.0.self_attn.k_proj.weight',
      'mtp.layers.0.self_attn.v_proj.weight',
      'mtp.layers.0.self_attn.o_proj.weight',
      'mtp.layers.0.self_attn.q_norm.weight',
      'mtp.layers.0.self_attn.k_norm.weight'
    ]
  },
  mtp_mlp: {
    title: 'SwiGLU 前馈网络子层 (4 个 mtp.* 张量)',
    shape: 'gate/up:[12288, 4096] · down:[4096, 12288]',
    body: '包含注意力后 Pre-Norm 与 SwiGLU 的 gate_proj、up_proj、down_proj 三个矩阵（共 1 + 3 = 4 个张量），带残差连接。',
    tensors: [
      'mtp.layers.0.post_attention_layernorm.weight',
      'mtp.layers.0.mlp.gate_proj.weight',
      'mtp.layers.0.mlp.up_proj.weight',
      'mtp.layers.0.mlp.up_proj / down_proj.weight'
    ]
  },
  mtp_norm: {
    title: 'MTP 输出归一化 mtp.norm (1 个 mtp.* 张量)',
    shape: '[4096]',
    body: '将单层 MTP 输出对齐到与左塔 Final RMSNorm 相同的 Post-Norm 表示空间，一方面送入共享 LM Head 解码草稿词 dₖ，另一方面作为下一步级联输入 hₖ！',
    tensors: ['mtp.norm.weight']
  },
  mtp_sash: {
    title: 'Shared LM Head (SASH 子词表裁剪加速)',
    shape: '复用 lm_head · 动作态裁剪至 4,096 活跃词',
    body: '零新增参数复用左塔 LM Head；在动作解码阶段仅计算 4K 动作子词表 logits（思考阶段计算 64K 高频子词表），大幅削减草拟阶段访存瓶颈。',
    tensors: ['复用 model.lm_head.weight (0 新增 mtp.* 张量)']
  },
  mtp_embed: {
    title: 'Shared Embedding (零参数复用左塔词表)',
    shape: '复用 embed_tokens · [248320, 4096]',
    body: '第 1 步查左塔刚确认的权威词 t₁，第 2、3 步级联查右塔自己刚草拟出的草稿词 d₁、d₂，得到对应的 d=4096 词向量 eₖ。',
    tensors: ['复用 model.embed_tokens.weight (0 新增 mtp.* 张量)']
  },
  left_embed: {
    title: '主干 Token Embedding (双塔共享)',
    shape: '[248320, 4096]',
    body: '248,320 词表嵌入矩阵，同时服务左塔 4 槽位并行校验输入与右塔级联草拟查表。',
    tensors: ['model.embed_tokens.weight']
  },
  left_deltanet: {
    title: '24 层 Gated DeltaNet 线性注意力块',
    shape: '8 组 × 3 层 = 24 层 · O(1) 状态显存',
    body: '每 4 层混合块中的前 3 层采用 Gated DeltaNet 线性递推注意力，长序列实时交互下 KV 状态显存恒定不膨胀。',
    tensors: ['model.layers.{i}.deltanet.*']
  },
  left_attn: {
    title: '8 层 Gated Full Attention 全注意力块',
    shape: '8 组 × 1 层 = 8 层 · 16Q / 4KV GQA',
    body: '每 4 层混合块穿插 1 层完整 GQA 注意力，精确检索远距离视觉帧与历史动作指令锚点。',
    tensors: ['model.layers.{i}.self_attn.*']
  },
  left_norm: {
    title: '主干 Final RMSNorm (权威态 h₀ 出口)',
    shape: '[4096]',
    body: '左塔 32 层计算完毕后经过 model.norm 输出 Post-Norm 权威隐藏态 h₀，跨列直接喂给右塔底部 RMSNorm(h)，避免早期层梯度耦合干扰。',
    tensors: ['model.norm.weight']
  },
  left_head: {
    title: '主干 LM Head + Softmax (4 槽位并行校验出口)',
    shape: '[248320, 4096]',
    body: '单次前向同时输出 4 个校验槽位的真实分布，逐槽比对右塔 3 词草稿并额外白赚 1 个权威新词 t₁。',
    tensors: ['lm_head.weight']
  }
};

const wrap = document.getElementById('rootWrap');
document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    wrap.className = 'wrap mode-' + btn.dataset.mode;
  };
});

function selectModule(key) {
  const info = MODULES[key];
  if (!info) return;
  document.querySelectorAll('.mod').forEach(m => m.classList.toggle('selected', m.dataset.key === key));
  document.getElementById('detailTitle').textContent = info.title;
  document.getElementById('detailShape').textContent = info.shape;
  document.getElementById('detailBody').textContent = info.body;
  document.getElementById('detailTensors').innerHTML = info.tensors.map(t => '<span class="tensor-chip">' + t + '</span>').join('');
}

document.querySelectorAll('.mod').forEach(mod => {
  mod.onclick = () => selectModule(mod.dataset.key);
});
selectModule('mtp_attn');
</script>
</body>
</html>
```
