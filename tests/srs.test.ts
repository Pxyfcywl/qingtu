import { describe, expect, it } from 'vitest';
import { addQuestionNode, newNetworkDocument } from '../src/domain/network';
import {
  buildDailyReviewPlan,
  DEFAULT_DAILY_NEW_LIMIT,
  formatLocalDayKey,
  gradeSrsCard,
  previewSrsIntervals,
} from '../src/domain/srs';
import { validateDocument } from '../src/domain/tree';

describe('Anki / FSRS-4.5 + 同日重练间隔记忆引擎（与知识网络手动 ✕/○/✓ 独立）', () => {
  const BASE_NOW = new Date('2027-01-02T14:00:00+08:00').getTime();

  it('每日新题默认限额 10 道，且严格优先抽取最近新增的未入卡问题（支持 createdAt 与历史连线顺序）', () => {
    const doc = newNetworkDocument('dspark 源码阅读');
    const createdIds: string[] = [];
    for (let i = 1; i <= 15; i++) {
      const qid = addQuestionNode(doc, doc.rootId, {
        title: `问题 #${i}`,
      });
      // Simulate monotonic creation timestamps (1..15)
      doc.nodes[qid].createdAt = BASE_NOW + i * 1000;
      createdIds.push(qid);
    }

    const plan = buildDailyReviewPlan([doc], { nowMs: BASE_NOW });
    expect(plan.dailyNewLimit).toBe(DEFAULT_DAILY_NEW_LIMIT);
    expect(plan.counts.newToday).toBe(10);
    expect(plan.totalPoolCount).toBe(15);
    expect(plan.totalUnseenCount).toBe(15);

    // 优先抽取最近加入的 10 道：#15, #14, ..., #6
    expect(plan.newQueue.map(c => c.node.title)).toEqual([
      '问题 #15',
      '问题 #14',
      '问题 #13',
      '问题 #12',
      '问题 #11',
      '问题 #10',
      '问题 #9',
      '问题 #8',
      '问题 #7',
      '问题 #6',
    ]);
    expect(plan.nextCard?.node.title).toBe('问题 #15');

    // 验证历史无 createdAt 文档同样按 networkEdges 追加先后倒序抽取最新问题
    const legacyDoc = newNetworkDocument('历史知识网络');
    const l1 = addQuestionNode(legacyDoc, legacyDoc.rootId, { title: '最早的问题' });
    const l2 = addQuestionNode(legacyDoc, legacyDoc.rootId, { title: '中间的问题' });
    const l3 = addQuestionNode(legacyDoc, legacyDoc.rootId, { title: '最后新加的问题' });
    delete legacyDoc.nodes[l1].createdAt;
    delete legacyDoc.nodes[l2].createdAt;
    delete legacyDoc.nodes[l3].createdAt;

    const legacyPlan = buildDailyReviewPlan([legacyDoc], { nowMs: BASE_NOW });
    expect(legacyPlan.newQueue.map(c => c.node.title)).toEqual([
      '最后新加的问题',
      '中间的问题',
      '最早的问题',
    ]);
  });

  it('四档评分：前两档（完全忘记 / 记住一半）无论新卡还是复习卡均留在当日重练队列，后两档按 FSRS 进入跨天复习，且绝不篡改手动 mastery (✕/○/✓)', () => {
    const doc = newNetworkDocument('核心事项');
    const q1 = addQuestionNode(doc, doc.rootId, { title: 'Verify 残差重采样公式是什么？' });
    doc.nodes[q1].mastery = 'mastered'; // 人类手动标记为 ✓

    // 新卡四档时间预览：1 分钟 / 5 分钟 / 1 天 / 4 天
    const previews = previewSrsIntervals(undefined, BASE_NOW);
    expect(previews).toEqual({
      again: '1 分钟',
      hard: '5 分钟',
      good: '1 天',
      easy: '4 天',
    });

    // 1. 选择「完全忘记」(again) -> 进入 learning (1 分钟同日重练)，且消耗今日 1 个新题名额
    const s1 = gradeSrsCard(undefined, 'again', BASE_NOW);
    doc.nodes[q1].srs = s1;
    expect(s1.state).toBe('learning');
    expect(s1.scheduledDays).toBe(0);
    expect(s1.introducedOn).toBe(formatLocalDayKey(BASE_NOW));
    expect(doc.nodes[q1].mastery).toBe('mastered'); // 人类手动 ✕/○/✓ 完全保持不变！
    expect(() => validateDocument(doc)).not.toThrow();

    // 同一天仍处于今日重练队列（learningToday = 1）
    const planAfterAgain = buildDailyReviewPlan([doc], { nowMs: BASE_NOW + 10_000 });
    expect(planAfterAgain.introducedTodayCount).toBe(1);
    expect(planAfterAgain.remainingNewQuota).toBe(9);
    expect(planAfterAgain.counts.learningToday).toBe(1);
    expect(planAfterAgain.nextCard?.nodeId).toBe(q1);

    // 2. 1 分钟后再答，选择「记住一半」(hard) -> 依旧留在当日 learning (5 分钟后继续重练！)
    const s2 = gradeSrsCard(s1, 'hard', BASE_NOW + 60_000);
    doc.nodes[q1].srs = s2;
    expect(s2.state).toBe('learning');
    expect(s2.scheduledDays).toBe(0);

    // 3. 5 分钟后再答，选择「能说出来」(good) -> 毕业进入跨天 review (1 天后)，今日队列清空！
    const s3 = gradeSrsCard(s2, 'good', BASE_NOW + 6 * 60_000);
    doc.nodes[q1].srs = s3;
    expect(s3.state).toBe('review');
    expect(s3.scheduledDays).toBe(1);

    const planGraduatedToday = buildDailyReviewPlan([doc], { nowMs: BASE_NOW + 7 * 60_000 });
    expect(planGraduatedToday.counts.totalDueToday).toBe(0);
    expect(planGraduatedToday.nextCard).toBeNull();

    // 4. 次日到期复习：若在已毕业复习卡上选「记住一半」(hard)，同样进入 relearning (10 分钟同日重练)，过关后保留 FSRS 增长间隔
    const nextDay = BASE_NOW + 25 * 3600_000;
    const dueTomorrow = buildDailyReviewPlan([doc], { nowMs: nextDay });
    expect(dueTomorrow.counts.reviewToday).toBe(1);

    const s4HardOnReview = gradeSrsCard(s3, 'hard', nextDay);
    expect(s4HardOnReview.state).toBe('relearning');
    expect(s4HardOnReview.scheduledDays).toBe(0);

    const s5PassRelearn = gradeSrsCard(s4HardOnReview, 'good', nextDay + 10 * 60_000);
    expect(s5PassRelearn.state).toBe('review');
    expect(s5PassRelearn.scheduledDays).toBeGreaterThanOrEqual(2);

    // 5. 后续再次按期「轻轻松松」(easy) 复习，FSRS 间隔显著拉长
    const futureDay = nextDay + s5PassRelearn.scheduledDays * 86_400_000;
    const s6Easy = gradeSrsCard(s5PassRelearn, 'easy', futureDay);
    expect(s6Easy.state).toBe('review');
    expect(s6Easy.scheduledDays).toBeGreaterThan(s5PassRelearn.scheduledDays + 2);
    expect(doc.nodes[q1].mastery).toBe('mastered');
  });
});
