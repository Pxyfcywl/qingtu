import { describe, expect, it } from 'vitest';
import {
  applyNoAutocorrectDomAttrs,
  NO_AUTOCORRECT_ATTRS,
} from '../src/domain/input-hygiene';
import { autoCorrectLatexInput } from '../src/domain/latex-preview';

describe('input-hygiene & formula-only LaTeX correction isolation', () => {
  it('exposes explicit spellcheck=false, autocorrect=off, autocapitalize=off attributes', () => {
    expect(NO_AUTOCORRECT_ATTRS).toEqual({
      spellCheck: false,
      autoCorrect: 'off',
      autoCapitalize: 'off',
    });

    const fakeAttrs = new Map<string, string>();
    const fakeEl = {
      spellcheck: true,
      setAttribute(k: string, v: string) {
        fakeAttrs.set(k, v);
      },
    } as unknown as HTMLElement;

    applyNoAutocorrectDomAttrs(fakeEl);
    expect(fakeEl.spellcheck).toBe(false);
    expect(fakeAttrs.get('spellcheck')).toBe('false');
    expect(fakeAttrs.get('autocorrect')).toBe('off');
    expect(fakeAttrs.get('autocapitalize')).toBe('off');
  });

  it('keeps LaTeX Chinese-IME syntax auto-correction working for formula popovers without altering technical words', () => {
    // Formula popover converts Chinese顿号/fullwidth braces in LaTeX commands:
    const fixed = autoCorrectLatexInput('、frac｛a｝｛b｝');
    expect(fixed.corrected).toBe(true);
    expect(fixed.text).toBe('\\frac{a}{b}');

    // Plain technical identifiers like dspark / Ckpt_trainer are never touched even inside formula text:
    const untouched = autoCorrectLatexInput('dspark + Ckpt_trainer');
    expect(untouched.corrected).toBe(false);
    expect(untouched.text).toBe('dspark + Ckpt_trainer');
  });
});
