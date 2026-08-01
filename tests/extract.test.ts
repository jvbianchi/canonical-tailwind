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
      "import { cn } from './utils';\nconst value = cn('overflow-ellipsis', condition && '[color:red]/100');",
      'fixture.ts',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      "import { cn } from './utils';\nconst value = cn('text-ellipsis', condition && 'text-[red]');",
    );
  });

  it('skips dynamic template literals', () => {
    const result = processSource(
      "import { cn } from './utils';\n" +
        'const value = cn(`overflow-ellipsis ${activeClass}`);',
      'fixture.ts',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      "import { cn } from './utils';\n" +
        'const value = cn(`overflow-ellipsis ${activeClass}`);',
    );
    expect(result.replacements).toHaveLength(0);
  });

  it('preserves JavaScript escapes when rewriting a string', () => {
    const result = processSource(
      "import { cn } from './utils';\nconst value = cn('overflow-ellipsis before:content-[\\'x\\']');",
      'fixture.ts',
      designSystem,
      { collapse: false, rem: 16 },
    );

    expect(result.output).toBe(
      "import { cn } from './utils';\nconst value = cn('text-ellipsis before:content-[\\'x\\']');",
    );
  });

  it('does not rewrite comments, examples, snapshots, or object methods', () => {
    const source = [
      "// cn('overflow-ellipsis')",
      "/* cn('overflow-ellipsis') */",
      `const snippet = "cn('overflow-ellipsis')";`,
      `expect(output).toBe('<div class="overflow-ellipsis">');`,
      "styles.cn('overflow-ellipsis');",
      "const pattern = /cn\\('overflow-ellipsis'\\)/;",
    ].join('\n');

    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });

  it('only rewrites explicitly supported Vue bound properties', () => {
    const source = [
      `<img :alt="'overflow-ellipsis'" v-bind:title="'start-4'" />`,
      `<USlideover :ui="{ content: 'max-w-[540px]' }" />`,
      `<div :class="active ? 'overflow-ellipsis' : 'start-4'" />`,
    ].join('\n');

    const result = processSource(source, 'fixture.vue', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      [
        `<img :alt="'overflow-ellipsis'" v-bind:title="'start-4'" />`,
        `<USlideover :ui="{ content: 'max-w-135' }" />`,
        `<div :class="active ? 'text-ellipsis' : 'inset-s-4'" />`,
      ].join('\n'),
    );
  });

  it('supports JSX expression and Astro class list literals', () => {
    const source = [
      `<div className={'overflow-ellipsis start-4'} />`,
      `<div class:list={['overflow-ellipsis', active && 'start-4']} />`,
    ].join('\n');

    const result = processSource(source, 'fixture.astro', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      [
        `<div className={'text-ellipsis inset-s-4'} />`,
        `<div class:list={['text-ellipsis', active && 'inset-s-4']} />`,
      ].join('\n'),
    );
  });

  it('leaves Svelte class directives unchanged', () => {
    const source = `<div class:overflow-ellipsis={active}></div>`;
    const result = processSource(source, 'fixture.svelte', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });

  it('matches helper parentheses across comments and regular expressions', () => {
    const source = [
      `import { cn } from './utils';`,
      `const value = cn(/\\)/.test(input) ? 'overflow-ellipsis' : 'start-4',`,
      `  /* a misleading ) */ condition && '[color:red]/100');`,
    ].join('\n');

    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      [
        `import { cn } from './utils';`,
        `const value = cn(/\\)/.test(input) ? 'text-ellipsis' : 'inset-s-4',`,
        `  /* a misleading ) */ condition && 'text-[red]');`,
      ].join('\n'),
    );
  });

  it('does not treat helper declarations as calls', () => {
    const source = `function cn(value = 'overflow-ellipsis') { return value; }`;
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });

  it('requires an imported helper binding', () => {
    const source = [
      `import type { cn } from './types';`,
      `const cn = (value: string) => value;`,
      `const label = cn('overflow-ellipsis');`,
    ].join('\n');
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });

  it('supports imported helper aliases but ignores commented imports', () => {
    const source = [
      `// import { cn } from './utils';`,
      `import classNames from 'clsx';`,
      `import { cn as cx } from './utils';`,
      `const ignored = cn('overflow-ellipsis');`,
      `const first = classNames('overflow-ellipsis');`,
      `const second = cx('start-4');`,
    ].join('\n');
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      [
        `// import { cn } from './utils';`,
        `import classNames from 'clsx';`,
        `import { cn as cx } from './utils';`,
        `const ignored = cn('overflow-ellipsis');`,
        `const first = classNames('text-ellipsis');`,
        `const second = cx('inset-s-4');`,
      ].join('\n'),
    );
  });

  it('does not rewrite a shadowed imported helper', () => {
    const source = [
      `import { cn } from './utils';`,
      `function render(cn: (value: string) => string) {`,
      `  return cn('overflow-ellipsis');`,
      `}`,
    ].join('\n');
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });

  it('handles shadowing with nested defaults and destructuring conservatively', () => {
    const sources = [
      [
        `import { cn } from './utils';`,
        `function render(value = fallback(), cn) {`,
        `  return cn('overflow-ellipsis');`,
        `}`,
      ].join('\n'),
      [
        `import { cn } from './utils';`,
        `function render() {`,
        `  const [value = fallback(), cn] = items;`,
        `  return cn('overflow-ellipsis');`,
        `}`,
      ].join('\n'),
    ];

    for (const source of sources) {
      const result = processSource(source, 'fixture.ts', designSystem, {
        collapse: false,
        rem: 16,
      });
      expect(result.output).toBe(source);
      expect(result.replacements).toHaveLength(0);
    }
  });

  it('does not treat documentation strings as helper shadowing', () => {
    const source = [
      `import { cn } from './utils';`,
      `const docs = "function cn(value)";`,
      `const value = cn('overflow-ellipsis');`,
    ].join('\n');
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      [
        `import { cn } from './utils';`,
        `const docs = "function cn(value)";`,
        `const value = cn('text-ellipsis');`,
      ].join('\n'),
    );
  });

  it('distinguishes regular expressions after JavaScript keywords in bindings', () => {
    const source =
      `<div :class="() => { return /'overflow-ellipsis'/.test(value) ` +
      `? 'start-4' : '' }" />`;
    const result = processSource(source, 'fixture.vue', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      `<div :class="() => { return /'overflow-ellipsis'/.test(value) ` +
        `? 'inset-s-4' : '' }" />`,
    );
  });

  it('continues scanning markup after prose apostrophes and URLs', () => {
    const source = `<p>It's documented at https://example.test</p><div class="overflow-ellipsis"></div>`;
    const result = processSource(source, 'fixture.html', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      `<p>It's documented at https://example.test</p><div class="text-ellipsis"></div>`,
    );
  });

  it('preserves class-list whitespace outside collapse mode', () => {
    const source = '<div class="  overflow-ellipsis\r\n  start-4  "></div>';
    const result = processSource(source, 'fixture.html', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(
      '<div class="  text-ellipsis\r\n  inset-s-4  "></div>',
    );
  });

  it('does not rewrite markup-like content inside a regular expression', () => {
    const source = `const pattern = /<div class="overflow-ellipsis">/;`;
    const result = processSource(source, 'fixture.ts', designSystem, {
      collapse: false,
      rem: 16,
    });

    expect(result.output).toBe(source);
    expect(result.replacements).toHaveLength(0);
  });
});
