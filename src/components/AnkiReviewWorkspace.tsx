import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  Eye,
  FileEdit,
  Plus,
  Share2,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { call } from '../bridge';
import { resolveNetworkNodeColor } from '../domain/network';
import {
  buildDailyReviewPlan,
  DEFAULT_DAILY_NEW_LIMIT,
  gradeSrsCard,
  previewSrsIntervals,
  SRS_RATING_META,
  type SrsDeckCard,
} from '../domain/srs';
import type { MindDocument, SrsCardState, SrsRating } from '../domain/types';
import { saveReviewedNetworkNode, showError, useApp } from '../state';
import { RichContent } from './RichContent';
import '../styles-srs.css';

interface ReviewUndoEntry {
  docId: string;
  nodeId: string;
  previousSrs: SrsCardState | undefined;
}

export default function AnkiReviewWorkspace({
  onReturnHome,
  onOpenNetworkNode,
}: {
  onReturnHome: () => void;
  onOpenNetworkNode: (docId: string, nodeId: string, openEditor: boolean) => void;
}) {
  const { library, doc: activeDoc } = useApp();
  const [docsById, setDocsById] = useState<Record<string, MindDocument>>({});
  const [loading, setLoading] = useState(true);
  const [filterDocId, setFilterDocId] = useState<string>('all');
  const [onlyWithAnswer, setOnlyWithAnswer] = useState<boolean>(false);
  const [extraNewAllowance, setExtraNewAllowance] = useState<number>(0);
  const [revealed, setRevealed] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [undoStack, setUndoStack] = useState<ReviewUndoEntry[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const networkMetaList = useMemo(
    () => (library?.documents ?? []).filter(d => d.docKind === 'network'),
    [library?.documents]
  );

  // Load all Knowledge Network documents from storage (using in-memory activeDoc when matched)
  useEffect(() => {
    let alive = true;
    const loadAll = async () => {
      setLoading(true);
      try {
        const nextMap: Record<string, MindDocument> = {};
        await Promise.all(
          networkMetaList.map(async item => {
            if (activeDoc && activeDoc.id === item.id) {
              nextMap[item.id] = activeDoc;
              return;
            }
            const loaded = await call<MindDocument>('load_document', { id: item.id });
            if (loaded) nextMap[item.id] = loaded;
          })
        );
        if (alive) {
          setDocsById(nextMap);
          setNowMs(Date.now());
        }
      } catch (error) {
        if (alive) showError(error);
      } finally {
        if (alive) setLoading(false);
      }
    };
    void loadAll();
    return () => {
      alive = false;
    };
  }, [networkMetaList, activeDoc]);

  // Refresh clock every 20s so 1m / 5m / 10m intra-day cards naturally mature as due
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const networkDocs = useMemo(
    () =>
      networkMetaList
        .map(item => (activeDoc?.id === item.id ? activeDoc : docsById[item.id]))
        .filter((d): d is MindDocument => Boolean(d)),
    [networkMetaList, docsById, activeDoc]
  );

  const plan = useMemo(
    () =>
      buildDailyReviewPlan(networkDocs, {
        nowMs,
        dailyNewLimit: DEFAULT_DAILY_NEW_LIMIT,
        extraNewAllowance,
        onlyWithAnswer,
        filterDocId,
      }),
    [networkDocs, nowMs, extraNewAllowance, onlyWithAnswer, filterDocId]
  );

  const currentCard: SrsDeckCard | null = plan.nextCard;
  const currentCardKey = currentCard ? `${currentCard.docId}:${currentCard.nodeId}` : '';

  // Reset answer reveal whenever the active question changes
  useEffect(() => {
    setRevealed(false);
  }, [currentCardKey]);

  const intervals = useMemo(
    () => previewSrsIntervals(currentCard?.node.srs, nowMs),
    [currentCard?.node.srs, nowMs]
  );

  const handleRate = useCallback(
    async (rating: SrsRating) => {
      if (!currentCard || submitting) return;
      const targetDoc =
        activeDoc?.id === currentCard.docId ? activeDoc : docsById[currentCard.docId];
      if (!targetDoc) return;
      const prevSrs = currentCard.node.srs ? structuredClone(currentCard.node.srs) : undefined;
      const ts = Date.now();
      const nextSrs = gradeSrsCard(prevSrs, rating, ts);

      setSubmitting(true);
      try {
        const savedDoc = await saveReviewedNetworkNode(
          targetDoc,
          currentCard.nodeId,
          nextSrs
        );
        setDocsById(prev => ({ ...prev, [savedDoc.id]: savedDoc }));
        setUndoStack(prev => [
          ...prev.slice(-29),
          {
            docId: currentCard.docId,
            nodeId: currentCard.nodeId,
            previousSrs: prevSrs,
          },
        ]);
        setRevealed(false);
        setNowMs(Date.now());
      } catch (error) {
        showError(error);
      } finally {
        setSubmitting(false);
      }
    },
    [currentCard, submitting, activeDoc, docsById]
  );

  const handleUndoRating = useCallback(async () => {
    if (!undoStack.length || submitting) return;
    const last = undoStack[undoStack.length - 1];
    const targetDoc = activeDoc?.id === last.docId ? activeDoc : docsById[last.docId];
    if (!targetDoc) return;

    setSubmitting(true);
    try {
      const savedDoc = await saveReviewedNetworkNode(
        targetDoc,
        last.nodeId,
        last.previousSrs
      );
      setDocsById(prev => ({ ...prev, [savedDoc.id]: savedDoc }));
      setUndoStack(prev => prev.slice(0, -1));
      setRevealed(false);
      setNowMs(Date.now());
    } catch (error) {
      showError(error);
    } finally {
      setSubmitting(false);
    };
  }, [undoStack, submitting, activeDoc, docsById]);

  // Keyboard shortcuts: Space/Enter reveals answer; 1/2/3/4 (or Space for 3) rates; Cmd/Ctrl+Z undoes last rating
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (
        (event.target as Element | null)?.closest(
          'input,textarea,select,[contenteditable="true"]'
        ) ||
        document.querySelector('dialog[open],.modal-backdrop')
      ) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void handleUndoRating();
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (!currentCard) return;

      if (!revealed) {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          setRevealed(true);
        }
        return;
      }

      if (event.key === '1') {
        event.preventDefault();
        void handleRate('again');
      } else if (event.key === '2') {
        event.preventDefault();
        void handleRate('hard');
      } else if (event.key === '3' || event.key === ' ') {
        event.preventDefault();
        void handleRate('good');
      } else if (event.key === '4') {
        event.preventDefault();
        void handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [currentCard, revealed, undoStack.length, handleRate, handleUndoRating]);

  const cardPhaseLabel = (srs: SrsCardState | undefined): { text: string; cls: string } => {
    if (!srs || srs.state === 'new') {
      return { text: '新卡片 · 最近加入', cls: 'phase-new' };
    }
    if (srs.state === 'learning' || srs.state === 'relearning') {
      return { text: '今日重练强化', cls: 'phase-learning' };
    }
    return {
      text: `间隔复习 · 上次间隔 ${Math.max(1, Math.round(srs.scheduledDays))} 天`,
      cls: 'phase-review',
    };
  };

  return (
    <div className="srs-workspace" aria-label="今日回顾记忆卡片工作区">
      <header className="srs-topbar">
        <div className="srs-topbar-left">
          <button type="button" className="srs-back-btn" onClick={onReturnHome}>
            <ArrowLeft size={16} />
            <span>返回首页</span>
          </button>
          <div className="srs-title-group">
            <BookOpenCheck size={19} color="#178e87" />
            <strong>今日回顾</strong>
            <span className="srs-quota-tag">
              每日新题 {DEFAULT_DAILY_NEW_LIMIT + extraNewAllowance} 道（今日已入卡{' '}
              {plan.introducedTodayCount}）
            </span>
          </div>
        </div>

        <div className="srs-topbar-right">
          {networkMetaList.length > 1 && (
            <select
              aria-label="筛选知识网络范围"
              className="srs-scope-select"
              value={filterDocId}
              onChange={e => setFilterDocId(e.target.value)}
            >
              <option value="all">全部知识网络 ({networkMetaList.length})</option>
              {networkMetaList.map(item => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            aria-pressed={onlyWithAnswer}
            className={`srs-filter-toggle ${onlyWithAnswer ? 'is-active' : ''}`}
            title="切换是否只抽取已填写正文答案笔记的问题"
            onClick={() => setOnlyWithAnswer(v => !v)}
          >
            {onlyWithAnswer ? '仅已写答案' : '全部问题'}
          </button>

          <div className="srs-queue-counters" aria-label="今日待答队列统计">
            <span className="srs-counter is-new" title="今日剩余新题额度（优先抽取最近加入的问题）">
              新题 <b>{plan.counts.newToday}</b>
            </span>
            <span
              className="srs-counter is-learning"
              title="选了「完全忘记」或「记住一半」需要在今天继续重练过关的题目"
            >
              今日重练 <b>{plan.counts.learningToday}</b>
            </span>
            <span className="srs-counter is-review" title="按 FSRS 遗忘曲线在今天到期的复习题目">
              待复习 <b>{plan.counts.reviewToday}</b>
            </span>
          </div>

          <button
            type="button"
            className="srs-undo-btn"
            disabled={undoStack.length === 0 || submitting}
            title="撤回上一题评分 (⌘Z)"
            onClick={() => void handleUndoRating()}
          >
            <Undo2 size={15} />
            <span>撤回</span>
          </button>
        </div>
      </header>

      <main className="srs-stage">
        {loading ? (
          <div className="srs-empty-card">
            <span>正在加载知识网络题库…</span>
          </div>
        ) : currentCard ? (
          <div className="srs-card-shell">
            <article className="srs-flashcard" data-srs-node-id={currentCard.nodeId}>
              <div className="srs-card-meta">
                <div className="srs-card-meta-left">
                  <span className="srs-deck-pill">
                    <Share2 size={12} />
                    <span>{currentCard.docTitle}</span>
                  </span>
                  <span
                    className={`net-color-dot color-${resolveNetworkNodeColor(currentCard.node)}`}
                  />
                  {(() => {
                    const ph = cardPhaseLabel(currentCard.node.srs);
                    return <span className={`srs-phase-badge ${ph.cls}`}>{ph.text}</span>;
                  })()}
                </div>

                <div className="srs-card-meta-actions">
                  <button
                    type="button"
                    className="srs-jump-link"
                    title="在知识网络图谱中定位该节点"
                    onClick={() =>
                      onOpenNetworkNode(currentCard.docId, currentCard.nodeId, false)
                    }
                  >
                    <span>在网络中查看 ↗</span>
                  </button>
                  <button
                    type="button"
                    className="srs-jump-link"
                    title="打开全页 Markdown 编辑器撰写或修改这道题的答案"
                    onClick={() =>
                      onOpenNetworkNode(currentCard.docId, currentCard.nodeId, true)
                    }
                  >
                    <FileEdit size={13} />
                    <span>{currentCard.hasAnswer ? '编辑答案' : '撰写答案'}</span>
                  </button>
                </div>
              </div>

              {/* QUESTION (Q) */}
              <section className="srs-question-section" aria-label="题目 Q">
                <span className="srs-qa-badge is-q">Q</span>
                <h1 className="srs-question-title">{currentCard.node.title}</h1>
              </section>

              {/* ANSWER (A) or REVEAL TRIGGER */}
              {!revealed ? (
                <section className="srs-hidden-answer-zone">
                  <p>先在脑海中尝试完整讲出核心概念、公式或源码流程，再点击显示答案自检</p>
                  <button
                    type="button"
                    className="srs-reveal-btn"
                    onClick={() => setRevealed(true)}
                  >
                    <Eye size={17} />
                    <span>显示答案</span>
                    <kbd>Space</kbd>
                  </button>
                </section>
              ) : (
                <section className="srs-answer-section" aria-label="答案 A">
                  <div className="srs-answer-divider">
                    <span className="srs-qa-badge is-a">A</span>
                    <span>参考答案与笔记</span>
                  </div>
                  {currentCard.hasAnswer ? (
                    <div className="srs-answer-rich-body">
                      <RichContent body={currentCard.node.body} />
                    </div>
                  ) : (
                    <div className="srs-answer-empty">
                      <span>该节点尚未填写文字答案笔记，可按刚才口述复盘的顺畅度直接选择下方档位，或</span>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNetworkNode(currentCard.docId, currentCard.nodeId, true)
                        }
                      >
                        立即去补充答案笔记 ↗
                      </button>
                    </div>
                  )}
                </section>
              )}
            </article>

            {/* 4-GRADE ANKI RATING BAR */}
            {revealed && (
              <div className="srs-rating-bar" role="group" aria-label="记忆掌握度四档评分">
                {(['again', 'hard', 'good', 'easy'] as const).map(rating => {
                  const meta = SRS_RATING_META[rating];
                  const intervalText = intervals[rating];
                  const needsTodayDrill = rating === 'again' || rating === 'hard';
                  return (
                    <button
                      key={rating}
                      type="button"
                      disabled={submitting}
                      data-srs-rate={rating}
                      className={`srs-rate-btn rate-${rating}`}
                      onClick={() => void handleRate(rating)}
                    >
                      <span className="srs-rate-interval">
                        {intervalText}
                        {needsTodayDrill ? ' · 今日重练' : ''}
                      </span>
                      <strong className="srs-rate-label">
                        <kbd>{meta.key}</kbd>
                        <span>{meta.label}</span>
                      </strong>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : plan.totalPoolCount === 0 ? (
          <div className="srs-empty-card">
            <Sparkles size={34} color="#178e87" />
            <h2>
              {onlyWithAnswer
                ? '当前没有已写答案笔记的知识网络问题'
                : '还没有可回顾的知识网络追问卡片'}
            </h2>
            <p>
              {onlyWithAnswer
                ? '可切换右上角「全部问题」直接对所有追问节点口述自测，或在知识网络中点击「展开全文」补充答案。'
                : '在「知识网络」中围绕核心事项延展追问问题后，系统会自动按每天 10 道新题（优先最近新增）为你安排间隔记忆回顾。'}
            </p>
            <div className="srs-empty-actions">
              {onlyWithAnswer && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setOnlyWithAnswer(false)}
                >
                  切换到全部问题
                </button>
              )}
              <button type="button" className="primary-button" onClick={onReturnHome}>
                返回首页
              </button>
            </div>
          </div>
        ) : (
          <div className="srs-empty-card is-done">
            <CheckCircle2 size={40} color="#16a34a" />
            <h2>今日回顾已全部完成</h2>
            <p>
              今日已完成 <strong>{plan.reviewedTodayCount}</strong> 道答题巩固（今日新入卡{' '}
              <strong>{plan.introducedTodayCount}</strong> 道，题库共{' '}
              <strong>{plan.totalPoolCount}</strong> 道追问，未入卡剩余{' '}
              <strong>{plan.totalUnseenCount}</strong> 道）。所有「完全忘记 / 记住一半」的卡片均已在今日重练过关。
            </p>
            <div className="srs-empty-actions">
              {plan.totalUnseenCount > 0 && (
                <button
                  type="button"
                  className="secondary-button srs-extra-btn"
                  onClick={() => setExtraNewAllowance(n => n + 5)}
                >
                  <Plus size={15} />
                  <span>额外加练 5 道新题</span>
                </button>
              )}
              <button type="button" className="primary-button" onClick={onReturnHome}>
                返回首页
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
