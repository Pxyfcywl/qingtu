import { describe, expect, it } from 'vitest';
import { finalizeReconstructedLatex } from '../src/domain/katex-html-to-latex';

describe('finalizeReconstructedLatex', () => {
  it('validates clean reconstructed LaTeX and repairs unbalanced partial-drag delimiters', () => {
    expect(
      finalizeReconstructedLatex('z_k = z_k^{\\text{base}} + W_2\\big(W_1[x_{k-1}]\\big)')
    ).toBe('z_k = z_k^{\\text{base}} + W_2\\big(W_1[x_{k-1}]\\big)');

    // Partial selection inside `\left( a + b \right)` where only `\left( a + b` was selected:
    expect(finalizeReconstructedLatex('\\left( W_1[x_{k-1}]')).toBe('( W_1[x_{k-1}]');

    expect(finalizeReconstructedLatex('   ')).toBeNull();
  });
});
