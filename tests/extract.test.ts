import { describe, expect, it } from 'vitest';
import { processSource } from '../src/extract.js';
import type { DesignSystem } from '../src/types.js';

const designSystem: DesignSystem = {
  canonicalizeCandidates(candidates) {
    return candidates.map((candidate) => {
      if (candidate === 'overflow-ellipsis') return 'text-ellipsis';
      if (candidate === 'start-4') return 'inset-s-4';
      if (candidate === '[color:red]/100') return 'text-[red]';
      if (candidate === 'max-w-[540px]') return 'max-w-135';
      return candidate;
    });
  },
};

describe('processSource', () => {
  it('rewrites static class attributes', () => {
    const result = processSource(
      '<div class="overflow-ellipsis start-4"></div>',
      'fixture.vue',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe('<div class="text-ellipsis inset-s-4"></div>');
    expect(result.replacements).toHaveLength(1);
  });

  it('rewrites Vue class binding string literals', () => {
    const result = processSource(
      '<div :class="[active ? \'overflow-ellipsis\' : \'start-4\']"></div>',
      'fixture.vue',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      '<div :class="[active ? \'text-ellipsis\' : \'inset-s-4\']"></div>',
    );
  });

  it('rewrites class strings inside Vue bound attribute expressions', () => {
    const result = processSource(
      '<USlideover :ui="{ content: \'w-full max-w-[540px]\' }" />',
      'fixture.vue',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      '<USlideover :ui="{ content: \'w-full max-w-135\' }" />',
    );
  });

  it('rewrites helper call string literals', () => {
    const result = processSource(
      "const value = cn('overflow-ellipsis', condition && '[color:red]/100');",
      'fixture.ts',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      "const value = cn('text-ellipsis', condition && 'text-[red]');",
    );
  });

  it('skips dynamic template literals', () => {
    const result = processSource(
      'const value = cn(`overflow-ellipsis ${activeClass}`);',
      'fixture.ts',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe('const value = cn(`overflow-ellipsis ${activeClass}`);');
    expect(result.replacements).toHaveLength(0);
  });
});
