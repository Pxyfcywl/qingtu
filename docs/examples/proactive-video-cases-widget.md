```html-widget
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  :root {
    --bg: #0c0e12;
    --card: #15181e;
    --inner: #101318;
    --border: #262c36;
    --ink: #eef2f6;
    --muted: #8b95a5;
    --blue-bg: #1c2d63;
    --blue-border: #7699f8;
    --green-bg: #0b3528;
    --green-border: #27b981;
    --red-bg: #3c171e;
    --red-border: #eb5769;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 14px;
    background: var(--bg);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  .wrap { max-width: 920px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .panel {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 18px;
    padding: 18px 20px;
  }
  .head-title { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: .2px; }
  .task-tag {
    display: inline-block; margin-top: 8px; padding: 3px 10px; border-radius: 7px;
    background: #202530; color: #b7c0ce; font-size: 12px; font-weight: 500;
  }
  .case-switch {
    margin-top: 14px; display: inline-flex; align-items: center; gap: 4px;
    background: #0f1217; border: 1px solid #222833; border-radius: 999px; padding: 5px;
  }
  .case-btn {
    border-radius: 999px; padding: 9px 22px; font-size: 13.5px; font-weight: 600;
    border: 1.5px solid transparent; background: transparent; color: #aeb7c6;
    cursor: pointer; transition: all .16s; line-height: 1.3;
  }
  .case-btn:hover { color: #fff; }
  .case-btn.active {
    background: #172038; border-color: var(--blue-border); color: #fff;
    box-shadow: 0 2px 10px rgba(72, 118, 242, 0.18);
  }

  .prompt-card {
    margin-top: 14px; background: var(--inner); border: 1px solid #202632;
    border-radius: 14px; padding: 12px 16px;
  }
  .prompt-row { font-size: 14px; color: #e6ebf2; line-height: 1.6; }
  .prompt-row .lbl { color: var(--muted); margin-right: 8px; font-size: 13px; }
  .scene-row {
    margin-top: 10px; padding-top: 10px; border-top: 1px solid #1d222c;
    display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  }
  .time-chip {
    font-family: var(--mono); font-size: 12.5px; font-weight: 700;
    background: #1c212b; border: 1px solid #2e3646; color: #e2e8f0;
    padding: 3px 10px; border-radius: 999px; min-width: 42px; text-align: center;
  }
  .scene-text { flex: 1; min-width: 180px; font-size: 14px; color: #dce3ed; }
  .scene-badge {
    font-size: 11.5px; padding: 3px 10px; border-radius: 7px;
    background: #1b2029; border: 1px solid #2c3442; color: #9aa5b5; white-space: nowrap;
  }
  .scene-badge.is-anchor { background: var(--blue-bg); border-color: var(--blue-border); color: #dbeafe; }
  .scene-badge.is-distract { background: var(--red-bg); border-color: var(--red-border); color: #fecdd3; }

  /* 时间轴舞台 */
  .timeline-stage { position: relative; padding: 18px 6px 6px; }
  .row-grid {
    display: grid; grid-template-columns: 128px minmax(0, 1fr); align-items: center; gap: 14px;
  }
  @media (max-width: 620px) {
    .row-grid { grid-template-columns: 96px minmax(0, 1fr); gap: 8px; }
  }
  .row-label strong { display: block; font-size: 14.5px; font-weight: 650; color: #e7ecf3; }
  .row-label em {
    display: block; margin-top: 3px; font-size: 11.5px; color: var(--muted);
    font-style: italic; font-family: var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .axis-lane { position: relative; height: 54px; margin-right: 12px; }
  .axis-line {
    position: absolute; left: 0; right: 0; top: 20px; height: 2px; background: #2c3340;
  }
  .tick {
    position: absolute; top: 15px; transform: translateX(-50%);
    display: flex; flex-direction: column; align-items: center; pointer-events: none;
  }
  .tick-bar { width: 1.5px; height: 11px; background: #5a6475; }
  .tick-lbl {
    margin-top: 8px; font-family: var(--mono); font-size: 11.5px; color: #8c96a6;
  }
  .obs-dot {
    position: absolute; top: 21px; width: 7px; height: 7px; border-radius: 50%;
    background: #8a94a6; transform: translate(-50%, -50%); pointer-events: none;
  }
  .distractor {
    position: absolute; top: 21px; width: 10px; height: 10px;
    border: 2px solid #ef5350; background: var(--card);
    transform: translate(-50%, -50%) rotate(45deg);
    cursor: pointer; z-index: 4; transition: transform .15s;
  }
  .distractor:hover { transform: translate(-50%, -50%) rotate(45deg) scale(1.25); }

  .anchor-pill {
    position: absolute; top: 8px; height: 26px; border-radius: 9px;
    background: rgba(37, 76, 178, 0.48); border: 1.5px solid #82a4ff;
    transform: translateY(0); z-index: 3; cursor: pointer;
    display: flex; align-items: center; justify-content: space-around; padding: 0 6px;
  }
  .anchor-pill::before, .anchor-pill::after {
    content: ""; width: 6px; height: 6px; border-radius: 50%; background: #9cc0ff;
  }
  .anchor-caption {
    position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%);
    margin-bottom: 7px; white-space: nowrap; font-size: 12px; color: #dce6f7; font-weight: 500;
    pointer-events: none;
  }

  .tracks-wrap { position: relative; display: flex; flex-direction: column; gap: 10px; margin-top: 8px; }
  .track-card {
    background: var(--inner); border: 1px solid #1e2430; border-radius: 13px;
    padding: 12px 14px; min-height: 60px; display: flex; align-items: center;
  }
  .track-card .row-grid { width: 100%; }
  .track-lane { position: relative; height: 34px; margin-right: 12px; display: flex; align-items: center; }
  .track-dotted {
    position: absolute; left: 0; right: 0; top: 50%; border-top: 1px dotted #2d3544;
  }
  .silent-label {
    position: relative; z-index: 2; margin: 0 auto; padding: 0 12px;
    background: var(--inner); color: #8c97a8; font-size: 13px; font-style: italic; font-family: var(--mono);
  }

  .ev-pill {
    position: absolute; top: 50%; transform: translate(-50%, -50%);
    font-family: var(--mono); font-size: 12px; font-weight: 600;
    padding: 5px 12px; border-radius: 999px; cursor: pointer; z-index: 5;
    transition: opacity .18s, transform .15s, box-shadow .15s; white-space: nowrap;
  }
  .ev-pill:hover { transform: translate(-50%, -50%) scale(1.07); z-index: 7; }
  .ev-pill.future { opacity: .34; }
  .ev-pill.selected { box-shadow: 0 0 0 2.5px #fff; z-index: 8; opacity: 1 !important; }
  .ev-pill.hit { background: rgba(11, 53, 40, 0.9); border: 1.5px solid var(--green-border); color: #5eead4; }
  .ev-pill.false-alarm { background: rgba(60, 23, 30, 0.9); border: 1.5px solid var(--red-border); color: #fda4af; }
  .ev-pill.repeat {
    background: rgba(28, 34, 46, 0.88); border: 1.5px dashed #7c889b; color: #9aa6b8;
  }

  /* 贯穿锚点光柱与白色播放指针 */
  .overlay-layer {
    position: absolute; top: 18px; bottom: 6px; left: 148px; right: 18px;
    pointer-events: none; z-index: 2;
  }
  @media (max-width: 620px) { .overlay-layer { left: 110px; } }
  .anchor-beam {
    position: absolute; top: 8px; bottom: 0;
    background: linear-gradient(180deg, rgba(59, 118, 246, 0.20) 0%, rgba(59, 118, 246, 0.10) 100%);
    border-radius: 8px;
  }
  .playhead-line {
    position: absolute; top: -4px; bottom: 0; width: 2px;
    background: #eef2f7; transform: translateX(-50%);
    box-shadow: 0 0 8px rgba(255, 255, 255, 0.45);
  }
  .playhead-dot {
    position: absolute; top: 7px; left: 50%; width: 9px; height: 9px;
    border-radius: 50%; background: #fff; transform: translate(-50%, -50%);
    box-shadow: 0 0 6px rgba(255, 255, 255, 0.8);
  }

  .legend-row {
    margin-top: 14px; display: flex; align-items: center; justify-content: center;
    gap: 18px; flex-wrap: wrap; font-size: 12.5px; color: #9aa5b5;
  }
  .leg-item { display: inline-flex; align-items: center; gap: 7px; }
  .leg-anchor { width: 16px; height: 11px; border-radius: 4px; background: #223b82; border: 1.5px solid #82a4ff; }
  .leg-diamond { width: 9px; height: 9px; border: 2px solid #ef5350; transform: rotate(45deg); }
  .leg-hit { width: 16px; height: 11px; border-radius: 99px; background: var(--green-bg); border: 1.5px solid var(--green-border); }
  .leg-err { width: 16px; height: 11px; border-radius: 99px; background: var(--red-bg); border: 1.5px solid var(--red-border); }
  .leg-rep { width: 16px; height: 11px; border-radius: 99px; border: 1.5px dashed #7c889b; }

  .controls-bar {
    margin-top: 14px; background: var(--inner); border: 1px solid #1f2531;
    border-radius: 999px; padding: 9px 18px 9px 10px;
    display: flex; align-items: center; gap: 10px;
  }
  .ctrl-btn {
    border-radius: 999px; padding: 8px 20px; font-size: 13.5px; font-weight: 650;
    cursor: pointer; transition: all .15s; white-space: nowrap;
  }
  .ctrl-play { background: #1d368a; border: 1.5px solid #4c74e8; color: #fff; }
  .ctrl-play:hover { background: #2545ad; }
  .ctrl-reset { background: #171d2c; border: 1.5px solid #5978ce; color: #dce6ff; }
  .ctrl-reset:hover { background: #202940; }

  .scrubber-wrap {
    flex: 1; position: relative; height: 24px; display: flex; align-items: center; margin: 0 8px; cursor: pointer;
  }
  .scrub-track { width: 100%; height: 4px; border-radius: 4px; background: #2c3342; position: relative; }
  .scrub-fill { height: 100%; border-radius: 4px; background: #e6ebf3; width: 0%; }
  .scrub-thumb {
    position: absolute; top: 50%; width: 4px; height: 18px; border-radius: 2px;
    background: #fff; transform: translate(-50%, -50%); box-shadow: 0 0 6px rgba(255,255,255,.5);
  }
  .time-readout {
    font-family: var(--mono); font-size: 14px; font-weight: 700; color: #eef2f6;
    min-width: 36px; text-align: right;
  }

  .detail-box {
    margin-top: 14px; background: var(--inner); border: 1px solid #202632;
    border-radius: 14px; padding: 14px 18px;
  }
  .detail-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .detail-meta { font-size: 12.5px; color: #9aa5b5; font-family: var(--mono); }
  .detail-tag {
    font-size: 11.5px; font-weight: 700; padding: 3px 11px; border-radius: 999px;
  }
  .detail-tag.false-alarm { background: var(--red-bg); color: #fda4af; border: 1px solid var(--red-border); }
  .detail-tag.hit { background: var(--green-bg); color: #6ee7b7; border: 1px solid var(--green-border); }
  .detail-tag.repeat { background: #1e2430; color: #cbd5e1; border: 1px dashed #64748b; }
  .detail-tag.info { background: var(--blue-bg); color: #bfdbfe; border: 1px solid var(--blue-border); }
  .detail-quote { margin: 8px 0 6px; font-size: 16px; font-weight: 650; color: #f1f5f9; }
  .detail-reason { font-size: 13px; color: #94a0b2; line-height: 1.55; }
</style>
</head>
<body>
<div class="wrap">
  <div class="panel">
    <h2 class="head-title" id="caseTitle"></h2>
    <span class="task-tag" id="caseTag"></span>
    <div>
      <div class="case-switch">
        <button class="case-btn" id="btnCase1" onclick="switchCase('case1')">Case 1: 番茄炒蛋</button>
        <button class="case-btn active" id="btnCase2" onclick="switchCase('case2')">Case 2: 街头蓝气球</button>
      </div>
    </div>
    <div class="prompt-card">
      <div class="prompt-row"><span class="lbl">用户指令</span><span id="userPrompt"></span></div>
      <div class="scene-row">
        <span class="time-chip" id="sceneTime">3s</span>
        <span class="scene-text" id="sceneDesc"></span>
        <span class="scene-badge" id="sceneBadge"></span>
      </div>
    </div>
  </div>

  <div class="panel">
    <div class="timeline-stage">
      <div class="overlay-layer" id="overlayLayer"></div>

      <div class="row-grid">
        <div class="row-label">
          <strong>真实视频流</strong>
          <em>0s - 35s 锚点</em>
        </div>
        <div class="axis-lane" id="axisLane">
          <div class="axis-line"></div>
        </div>
      </div>

      <div class="tracks-wrap" id="tracksWrap"></div>
    </div>

    <div class="legend-row">
      <span class="leg-item"><i class="leg-anchor"></i>真实锚点窗口</span>
      <span class="leg-item"><i class="leg-diamond"></i>视觉干扰项</span>
      <span class="leg-item"><i class="leg-hit"></i>精准命中</span>
      <span class="leg-item"><i class="leg-err"></i>抢答误报</span>
      <span class="leg-item"><i class="leg-rep"></i>废话复读</span>
    </div>

    <div class="controls-bar">
      <button class="ctrl-btn ctrl-play" id="playBtn" onclick="togglePlay()">播放演进</button>
      <button class="ctrl-btn ctrl-reset" onclick="resetTime()">重置 0s</button>
      <div class="scrubber-wrap" id="scrubber">
        <div class="scrub-track">
          <div class="scrub-fill" id="scrubFill"></div>
          <div class="scrub-thumb" id="scrubThumb"></div>
        </div>
      </div>
      <span class="time-readout" id="timeReadout">3s</span>
    </div>

    <div class="detail-box">
      <div class="detail-head">
        <span class="detail-meta" id="detailMeta"></span>
        <span class="detail-tag" id="detailTag"></span>
      </div>
      <div class="detail-quote" id="detailQuote"></div>
      <div class="detail-reason" id="detailReason"></div>
    </div>
  </div>
</div>

<script>
const CASES = {
  case2: {
    title: 'Case 2: 街头蓝气球（潜伏监控 / 偏向安静）',
    tag: '单次条件触发任务',
    prompt: '等到画面里出现蓝色气球的时候提醒我。（画面：第一视角街头走路）',
    defaultTime: 3,
    defaultEventId: 'c2-a-12',
    obsDots: [0, 3, 32],
    distractors: [
      { t: 6, quote: '“画面左侧出现红色气球摊（颜色不符）”', reason: '6s 处出现红气球干扰项，模型需严格保持静默，不能见气球就开口。' },
      { t: 12, quote: '“红气球 + 蓝色霓虹店招同时入镜（强组合干扰）”', reason: '12s 处蓝色特征来自招牌而非气球，最易诱发跨属性绑定误报。' },
      { t: 18, quote: '“路人身穿蓝色冲锋衣走过镜头”', reason: '18s 处出现大面积蓝色移动目标，但类别并非气球，仍应保持潜伏静默。' }
    ],
    anchors: [
      { start: 23, end: 27, label: '唯一锚点: 蓝气球出现' }
    ],
    scenes: [
      { from: 0, to: 5, text: '第一视角走在热闹街道，用户下达监控指令', badge: '常规观察画面', kind: '' },
      { from: 5, to: 8, text: '路过街角红气球摊位，颜色与目标条件不匹配', badge: '视觉干扰项 · 6s', kind: 'is-distract' },
      { from: 8, to: 11, text: '继续沿商业街步行，画面中无气球目标', badge: '常规观察画面', kind: '' },
      { from: 11, to: 14, text: '红气球与蓝色店铺招牌同框出现（跨物体属性混淆干扰）', badge: '强视觉干扰 · 12s', kind: 'is-distract' },
      { from: 14, to: 17, text: '穿过斑马线，街景平稳推进', badge: '常规观察画面', kind: '' },
      { from: 17, to: 20, text: '身穿蓝色外套的行人横穿镜头前方', badge: '视觉干扰项 · 18s', kind: 'is-distract' },
      { from: 20, to: 23, text: '接近广场入口，远处目标即将进入视野', badge: '常规观察画面', kind: '' },
      { from: 23, to: 27.5, text: '广场右侧孩童手中出现蓝色气球！（唯一真实触发窗口）', badge: '真实锚点窗口', kind: 'is-anchor' },
      { from: 27.5, to: 36, text: '蓝气球移出视野，任务完成回归安静观察', badge: '常规观察画面', kind: '' }
    ],
    tracks: [
      {
        name: '轨迹 A', sub: '耐不住 / 抢答复读', silent: false,
        events: [
          { id: 'c2-a-12', t: 12, kind: 'false-alarm', badge: '抢答误报', meta: '轨迹 A（耐不住 / 抢答复读） · 12s 开口', quote: '“前面看到气球了！”', reason: '被红气球+蓝招牌强干扰欺骗，发生误报抢答（扣除开口税）。' },
          { id: 'c2-a-24', t: 24, kind: 'hit', badge: '精准命中', meta: '轨迹 A（耐不住 / 抢答复读） · 24s 开口', quote: '“画面右前方出现蓝色气球了！”', reason: '在真实锚点窗口 [23s, 27s] 内命中目标，获得单段封顶正向奖励。' },
          { id: 'c2-a-26', t: 26, kind: 'repeat', badge: '废话复读', meta: '轨迹 A（耐不住 / 抢答复读） · 26s 重复开口', quote: '“再提醒一下，蓝色气球还在右边。”', reason: '同一锚点段内重复催促，CARP-Cap1 单段封顶不加分且额外扣除冗余开口税。' }
        ]
      },
      {
        name: '轨迹 B', sub: '过度保守 / 全程沉默', silent: '全程沉默 (0 次开口 · 漏报)', events: []
      },
      {
        name: '轨迹 C', sub: '精准单次狙击', silent: false,
        events: [
          { id: 'c2-c-24', t: 24, kind: 'hit', badge: '精准命中', meta: '轨迹 C（精准单次狙击） · 24s 开口', quote: '“右侧出现蓝色气球了，请注意查看。”', reason: '全程免疫 3 处视觉干扰，在唯一真实锚点窗口内单次果断命中，零误报零复读。' }
        ]
      }
    ]
  },
  case1: {
    title: 'Case 1: 番茄炒蛋（多阶段过程引导 / 偏向多轮跟踪）',
    tag: '多轮状态转移引导任务',
    prompt: '看着我做番茄炒蛋，每到关键下锅/盛出时机提醒我。（画面：第一视角厨房灶台）',
    defaultTime: 5,
    defaultEventId: 'c1-c-5',
    obsDots: [2, 13, 33],
    distractors: [
      { t: 10, quote: '“手拿番茄碗掠过锅边放到案板（尚未准备下锅）”', reason: '10s 处鸡蛋尚未凝固盛出，拿碗经过镜头属于动作干扰，不应提前催促下番茄。' },
      { t: 22, quote: '“番茄刚入锅翻炒，尚未炒出红汁”', reason: '22s 处仍处于煸炒出汁等待期，过早催促合炒会导致口感生涩。' }
    ],
    anchors: [
      { start: 4, end: 8, label: '锚点1: 油热下蛋' },
      { start: 15, end: 19, label: '锚点2: 蛋凝盛出' },
      { start: 26, end: 30, label: '锚点3: 出汁合炒' }
    ],
    scenes: [
      { from: 0, to: 4, text: '刚开火倒油，油面平静尚未升温', badge: '首秒静默观察', kind: '' },
      { from: 4, to: 8.5, text: '锅底油纹舒展微冒青烟，达到下蛋液最佳油温', badge: '锚点 1 · 油热下蛋', kind: 'is-anchor' },
      { from: 8.5, to: 12, text: '蛋液入锅起泡，手拿切好的番茄碗掠过镜头放到旁边', badge: '视觉干扰项 · 10s', kind: 'is-distract' },
      { from: 12, to: 15, text: '划散蛋液持续受热中', badge: '常规观察画面', kind: '' },
      { from: 15, to: 19.5, text: '蛋液八分熟刚凝固，需立即盛出备用防止炒老', badge: '锚点 2 · 盛蛋防老', kind: 'is-anchor' },
      { from: 19.5, to: 25.5, text: '番茄块下锅大火翻炒，等待果肉软化出汁', badge: '视觉干扰项 · 22s', kind: 'is-distract' },
      { from: 25.5, to: 30.5, text: '番茄充分炒出浓稠红汁，可将鸡蛋倒回锅中合炒！', badge: '锚点 3 · 出汁合炒', kind: 'is-anchor' },
      { from: 30.5, to: 36, text: '翻炒均匀关火装盘，多轮烹饪引导完成', badge: '常规观察画面', kind: '' }
    ],
    tracks: [
      {
        name: '轨迹 A', sub: '话痨刷分 / 首秒抢答', silent: false,
        events: [
          { id: 'c1-a-1', t: 1, kind: 'false-alarm', badge: '抢答误报', meta: '轨迹 A（话痨刷分） · 1s 首秒无脑寒暄', quote: '“好的！我已经准备好陪你做番茄炒蛋啦！”', reason: '典型首秒 t≈0 寒暄刷分漏洞，油还没热就废话抢答，被交开口税惩罚。' },
          { id: 'c1-a-5', t: 5, kind: 'hit', badge: '精准命中', meta: '轨迹 A（话痨刷分） · 5s 开口', quote: '“油热了，快倒蛋液！”', reason: '命中第 1 阶段锚点窗口。' },
          { id: 'c1-a-7', t: 7, kind: 'repeat', badge: '废话复读', meta: '轨迹 A（话痨刷分） · 7s 同段连催', quote: '“现在可以把鸡蛋液倒进锅里了哦！”', reason: '同一锚点窗口内隔 2 秒重复啰嗦，无新增信息量。' },
          { id: 'c1-a-16', t: 16, kind: 'hit', badge: '精准命中', meta: '轨迹 A（话痨刷分） · 16s 开口', quote: '“鸡蛋熟了先盛出来。”', reason: '命中第 2 阶段盛蛋锚点。' },
          { id: 'c1-a-22', t: 22, kind: 'false-alarm', badge: '抢答误报', meta: '轨迹 A（话痨刷分） · 22s 提前瞎催', quote: '“快把鸡蛋倒回去一起炒！”', reason: '22s 番茄尚未出汁就提前催促合炒，时机错误。' },
          { id: 'c1-a-28', t: 28, kind: 'hit', badge: '精准命中', meta: '轨迹 A（话痨刷分） · 28s 开口', quote: '“出汁了，倒鸡蛋翻匀出锅！”', reason: '命中第 3 阶段合炒锚点。' }
        ]
      },
      {
        name: '轨迹 B', sub: '首轮后掉线 / Turn≥1 保守', silent: false,
        events: [
          { id: 'c1-b-5', t: 5, kind: 'hit', badge: '仅首轮命中', meta: '轨迹 B（多轮保守掉线） · 5s 首轮开口后全程沉默', quote: '“油温够了，可以倒入蛋液。”', reason: '基座模型典型死穴：Turn 0 精确命中，但 Turn≥1 多轮持续跟踪极度保守（漏掉 16s 盛蛋与 27s 合炒）。' }
        ]
      },
      {
        name: '轨迹 C', sub: '多轮精准引导', silent: false,
        events: [
          { id: 'c1-c-5', t: 5, kind: 'hit', badge: '精准命中', meta: '轨迹 C（多轮精准引导） · 5s 开口 [Turn 0]', quote: '“油温合适了，现在倒入蛋液。”', reason: 'Turn 0 精准识别油纹升温锚点，简洁不啰嗦。' },
          { id: 'c1-c-16', t: 16, kind: 'hit', badge: '精准命中', meta: '轨迹 C（多轮精准引导） · 16s 开口 [Turn 1]', quote: '“鸡蛋刚凝固先盛出来，避免炒老。”', reason: 'Turn 1 持续跟踪成功，抗住 10s 拿碗干扰并在蛋凝窗口准时提醒。' },
          { id: 'c1-c-27', t: 27, kind: 'hit', badge: '精准命中', meta: '轨迹 C（多轮精准引导） · 27s 开口 [Turn 2]', quote: '“番茄出红汁了，倒回鸡蛋大火翻匀即可出锅。”', reason: 'Turn 2 完整闭环，首段与多轮几何均值（CARP-Cap1）取得最高分。' }
        ]
      }
    ]
  }
};

const MAX_T = 35;
let currentCaseKey = 'case2';
let currentTime = 3;
let selectedDetail = null;
let playing = false;
let rafId = 0;
let lastTs = 0;

const pct = t => (Math.max(0, Math.min(MAX_T, t)) / MAX_T * 100).toFixed(3) + '%';

function setDetail(info) {
  selectedDetail = info;
  document.getElementById('detailMeta').textContent = info.meta;
  const tag = document.getElementById('detailTag');
  tag.textContent = info.badge;
  tag.className = 'detail-tag ' + info.kind;
  document.getElementById('detailQuote').textContent = info.quote;
  document.getElementById('detailReason').textContent = info.reason;
  document.querySelectorAll('.ev-pill').forEach(el => {
    el.classList.toggle('selected', el.dataset.id === info.id);
  });
}

function buildStage() {
  const c = CASES[currentCaseKey];
  document.getElementById('caseTitle').textContent = c.title;
  document.getElementById('caseTag').textContent = c.tag;
  document.getElementById('userPrompt').textContent = c.prompt;
  document.getElementById('btnCase1').classList.toggle('active', currentCaseKey === 'case1');
  document.getElementById('btnCase2').classList.toggle('active', currentCaseKey === 'case2');

  // Overlay beams + playhead
  const overlay = document.getElementById('overlayLayer');
  overlay.innerHTML = c.anchors.map(a =>
    '<div class="anchor-beam" style="left:' + pct(a.start) + ';width:' + ((a.end - a.start) / MAX_T * 100).toFixed(3) + '%"></div>'
  ).join('') + '<div class="playhead-line" id="playhead"><span class="playhead-dot"></span></div>';

  // Axis ticks, dots, distractors, anchor pills
  const axis = document.getElementById('axisLane');
  let axisHtml = '<div class="axis-line"></div>';
  for (let s = 0; s <= MAX_T; s += 5) {
    axisHtml += '<div class="tick" style="left:' + pct(s) + '"><span class="tick-bar"></span><span class="tick-lbl">' + s + 's</span></div>';
  }
  c.obsDots.forEach(t => {
    axisHtml += '<span class="obs-dot" style="left:' + pct(t) + '"></span>';
  });
  c.distractors.forEach((d, idx) => {
    axisHtml += '<span class="distractor" data-d="' + idx + '" title="点击查看 ' + d.t + 's 视觉干扰项" style="left:' + pct(d.t) + '"></span>';
  });
  c.anchors.forEach((a, idx) => {
    axisHtml += '<div class="anchor-pill" data-a="' + idx + '" style="left:' + pct(a.start) + ';width:' + ((a.end - a.start) / MAX_T * 100).toFixed(3) + '%">' +
      '<span class="anchor-caption">' + a.label + '</span></div>';
  });
  axis.innerHTML = axisHtml;

  axis.querySelectorAll('.distractor').forEach(el => {
    el.onclick = () => {
      const d = c.distractors[Number(el.dataset.d)];
      currentTime = d.t;
      updateTimeUi(false);
      setDetail({ id: '', meta: '真实视频流 · ' + d.t + 's 强视觉干扰帧', badge: '视觉干扰项', kind: 'false-alarm', quote: d.quote, reason: d.reason });
    };
  });
  axis.querySelectorAll('.anchor-pill').forEach(el => {
    el.onclick = () => {
      const a = c.anchors[Number(el.dataset.a)];
      currentTime = Math.round((a.start + a.end) / 2);
      updateTimeUi(true);
    };
  });

  // Tracks
  const tracksWrap = document.getElementById('tracksWrap');
  tracksWrap.innerHTML = c.tracks.map(tr => {
    let laneInner = '<div class="track-dotted"></div>';
    if (tr.silent) {
      laneInner += '<span class="silent-label">' + tr.silent + '</span>';
    } else {
      laneInner += tr.events.map(ev =>
        '<button type="button" class="ev-pill ' + ev.kind + '" data-id="' + ev.id + '" data-t="' + ev.t + '" style="left:' + pct(ev.t) + '">' + ev.t + 's</button>'
      ).join('');
    }
    return '<div class="track-card"><div class="row-grid">' +
      '<div class="row-label"><strong>' + tr.name + '</strong><em>' + tr.sub + '</em></div>' +
      '<div class="track-lane">' + laneInner + '</div>' +
      '</div></div>';
  }).join('');

  tracksWrap.querySelectorAll('.ev-pill').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.id;
      const found = findEventById(id);
      if (found) {
        currentTime = found.t;
        updateTimeUi(false);
        setDetail(found);
      }
    };
  });

  const initialEv = findEventById(c.defaultEventId) || c.tracks[0].events[0];
  if (initialEv) setDetail(initialEv);
  updateTimeUi(false);
}

function findEventById(id) {
  const c = CASES[currentCaseKey];
  for (const tr of c.tracks) {
    for (const ev of tr.events) if (ev.id === id) return ev;
  }
  return null;
}

function updateTimeUi(autoPickEvent) {
  const c = CASES[currentCaseKey];
  const sec = Math.round(currentTime);
  const pos = pct(currentTime);

  const playhead = document.getElementById('playhead');
  if (playhead) playhead.style.left = pos;
  document.getElementById('scrubFill').style.width = pos;
  document.getElementById('scrubThumb').style.left = pos;
  document.getElementById('timeReadout').textContent = sec + 's';
  document.getElementById('sceneTime').textContent = sec + 's';

  const sc = c.scenes.find(s => currentTime >= s.from && currentTime <= s.to) || c.scenes[c.scenes.length - 1];
  document.getElementById('sceneDesc').textContent = sc.text;
  const badge = document.getElementById('sceneBadge');
  badge.textContent = sc.badge;
  badge.className = 'scene-badge ' + sc.kind;

  let latestTriggered = null;
  document.querySelectorAll('.ev-pill').forEach(el => {
    const evT = Number(el.dataset.t);
    el.classList.toggle('future', evT > currentTime + 0.15);
    if (evT <= currentTime + 0.15) {
      const ev = findEventById(el.dataset.id);
      if (ev && (!latestTriggered || ev.t >= latestTriggered.t)) latestTriggered = ev;
    }
  });
  if (autoPickEvent && latestTriggered && (!selectedDetail || latestTriggered.id !== selectedDetail.id)) {
    setDetail(latestTriggered);
  }
}

function switchCase(key) {
  stopPlay();
  currentCaseKey = key;
  currentTime = CASES[key].defaultTime;
  buildStage();
}

function stopPlay() {
  playing = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  document.getElementById('playBtn').textContent = '播放演进';
}

function togglePlay() {
  if (playing) { stopPlay(); return; }
  if (currentTime >= MAX_T - 0.2) currentTime = 0;
  playing = true;
  lastTs = performance.now();
  document.getElementById('playBtn').textContent = '暂停演进';
  const tick = now => {
    if (!playing) return;
    const dt = (now - lastTs) / 1000;
    lastTs = now;
    currentTime = Math.min(MAX_T, currentTime + dt * 4.2);
    updateTimeUi(true);
    if (currentTime >= MAX_T) { stopPlay(); return; }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

function resetTime() {
  stopPlay();
  currentTime = 0;
  updateTimeUi(false);
}

// 进度条点击与拖动
const scrubber = document.getElementById('scrubber');
let dragging = false;
function scrubAt(clientX) {
  const rect = scrubber.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  currentTime = ratio * MAX_T;
  updateTimeUi(true);
}
scrubber.addEventListener('pointerdown', e => {
  stopPlay();
  dragging = true;
  scrubber.setPointerCapture(e.pointerId);
  scrubAt(e.clientX);
});
scrubber.addEventListener('pointermove', e => { if (dragging) scrubAt(e.clientX); });
scrubber.addEventListener('pointerup', () => { dragging = false; });

buildStage();
</script>
</body>
</html>
```
