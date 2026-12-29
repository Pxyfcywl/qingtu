import { memo } from 'react';
import type { RichNode } from '../domain/types';
import type { OutlineSegment } from '../domain/outline';
import type { BentoSlideLayout, SplitSlideLayout } from '../domain/presentation';
import { Formula, RichContent } from './RichContent';

export function RichSlideTitle({ segments }: { segments?: OutlineSegment[] }) {
  if (!segments?.length) return null;
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'math') {
          return (
            <span key={idx} className="slide-heading-math">
              <Formula latex={seg.latex} inline />
            </span>
          );
        }
        if (seg.kind === 'code') {
          return (
            <code key={idx} className="slide-heading-code">
              {seg.text}
            </code>
          );
        }
        return <span key={idx}>{seg.text}</span>;
      })}
    </>
  );
}

export const PresentationBodyView = memo(function PresentationBodyView({
  body,
  bento,
  split,
}: {
  body: RichNode;
  bento?: BentoSlideLayout;
  split?: SplitSlideLayout;
}) {
  if (bento && bento.cards.length >= 2) {
    return (
      <div className="presentation-bento-shell">
        {bento.lead && (
          <div className="presentation-bento-lead" data-subdoc="bento-lead">
            <RichContent body={bento.lead} />
          </div>
        )}
        <div
          className={`presentation-bento-grid cols-${bento.columns} count-${bento.cards.length} ${
            bento.cards.length <= bento.columns ? 'single-row' : 'multi-row'
          }`}
        >
          {bento.cards.map((card, cardIdx) => (
            <section
              key={card.index}
              className="presentation-bento-card"
              data-bento-card={cardIdx}
            >
              <header className="bento-card-header">
                <span className="bento-card-num">
                  {String(card.index).padStart(2, '0')}
                </span>
                <h3>
                  <RichSlideTitle segments={card.titleSegments} />
                </h3>
              </header>
              <div className="bento-card-body" data-subdoc={`bento-${cardIdx}`}>
                <RichContent body={card.body} />
              </div>
            </section>
          ))}
        </div>
      </div>
    );
  }

  if (split) {
    const ratioClass = split.ratio === '5:6' ? 'ratio-5-6' : 'ratio-1-1';
    return (
      <div
        className={`presentation-split-grid ${ratioClass} ${
          split.visualFirst ? 'is-visual-first' : ''
        }`}
      >
        {split.visualFirst ? (
          <>
            <div className="presentation-split-visual" data-subdoc="split-visual">
              <RichContent body={split.visualBody} />
            </div>
            <div className="presentation-split-narrative" data-subdoc="split-narrative">
              <RichContent body={split.narrativeBody} />
            </div>
          </>
        ) : (
          <>
            <div className="presentation-split-narrative" data-subdoc="split-narrative">
              <RichContent body={split.narrativeBody} />
            </div>
            <div className="presentation-split-visual" data-subdoc="split-visual">
              <RichContent body={split.visualBody} />
            </div>
          </>
        )}
      </div>
    );
  }

  return <RichContent body={body} />;
});
