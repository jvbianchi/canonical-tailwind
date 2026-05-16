import MagicString from 'magic-string';
import type { DesignSystem, Replacement } from './types.js';

type LiteralRange = {
  start: number;
  end: number;
  value: string;
};

type ProcessOptions = {
  collapse: boolean;
  rem: number;
  tokenCache?: Map<string, string>;
};

const STATIC_CLASS_ATTRIBUTE_RE =
  /(?<![:\w-])(?:class|className)\s*=\s*(["'])([\s\S]*?)\1/g;
const VUE_CLASS_BINDING_RE =
  /(?<![\w-])(?::class|v-bind:class)\s*=\s*(["'])([\s\S]*?)\1/g;
const VUE_BOUND_ATTRIBUTE_RE =
  /(?<![\w-])(?::[\w:-]+|v-bind:[\w:-]+)\s*=\s*(["'])([\s\S]*?)\1/g;
const CLASS_HELPERS = new Set(['clsx', 'cn', 'cva', 'tv', 'twMerge']);

export function processSource(
  source: string,
  file: string,
  designSystem: DesignSystem,
  options: ProcessOptions,
): { output: string; replacements: Replacement[]; skipped: string[] } {
  const edits = new MagicString(source);
  const replacements: Replacement[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  const handleLiteral = (range: LiteralRange) => {
    const key = `${range.start}:${range.end}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);

    const canonical = canonicalizeClassList(range.value, designSystem, options);
    if (canonical === null) {
      skipped.push('dynamic or non-class literal skipped');
      return;
    }
    if (canonical === range.value) {
      return;
    }

    edits.overwrite(range.start, range.end, canonical);
    replacements.push({
      file,
      ...lineColumnAt(source, range.start),
      from: range.value,
      to: canonical,
    });
  };

  collectStaticClassAttributes(source).forEach(handleLiteral);
  collectVueClassBindingLiterals(source).forEach(handleLiteral);
  collectVueBoundAttributeLiterals(source).forEach(handleLiteral);
  collectHelperCallLiterals(source).forEach(handleLiteral);

  return {
    output: edits.toString(),
    replacements,
    skipped,
  };
}

function canonicalizeClassList(
  value: string,
  designSystem: DesignSystem,
  options: ProcessOptions,
): string | null {
  if (value.includes('${')) {
    return null;
  }

  const tokens = value.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return value;
  }

  const canonicalTokens = options.collapse
    ? designSystem.canonicalizeCandidates(tokens, {
        rem: options.rem,
        collapse: true,
        logicalToPhysical: true,
      })
    : tokens.map((token) => canonicalizeToken(token, designSystem, options));

  if (canonicalTokens.some((token) => typeof token !== 'string' || token.length === 0)) {
    return value;
  }

  return canonicalTokens.join(' ');
}

function canonicalizeToken(
  token: string,
  designSystem: DesignSystem,
  options: ProcessOptions,
): string {
  const cached = options.tokenCache?.get(token);
  if (cached !== undefined) {
    return cached;
  }

  const canonical = designSystem.canonicalizeCandidates([token], { rem: options.rem })[0] ?? token;
  options.tokenCache?.set(token, canonical);
  return canonical;
}

function collectStaticClassAttributes(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  for (const match of source.matchAll(STATIC_CLASS_ATTRIBUTE_RE)) {
    if (match.index === undefined) {
      continue;
    }
    const value = match[2] ?? '';
    const valueStart = match.index + match[0].indexOf(value);
    ranges.push({ start: valueStart, end: valueStart + value.length, value });
  }
  return ranges;
}

function collectVueClassBindingLiterals(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  for (const match of source.matchAll(VUE_CLASS_BINDING_RE)) {
    if (match.index === undefined) {
      continue;
    }
    const expression = match[2] ?? '';
    const expressionStart = match.index + match[0].indexOf(expression);
    ranges.push(...collectStringLiterals(expression, expressionStart));
  }
  return ranges;
}

function collectVueBoundAttributeLiterals(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  for (const match of source.matchAll(VUE_BOUND_ATTRIBUTE_RE)) {
    if (match.index === undefined) {
      continue;
    }
    const expression = match[2] ?? '';
    const expressionStart = match.index + match[0].indexOf(expression);
    ranges.push(...collectStringLiterals(expression, expressionStart));
  }
  return ranges;
}

function collectHelperCallLiterals(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  for (const match of source.matchAll(/\b[A-Za-z_$][\w$]*\s*\(/g)) {
    if (match.index === undefined) {
      continue;
    }
    const name = match[0].replace(/\s*\($/, '');
    if (!CLASS_HELPERS.has(name)) {
      continue;
    }

    const openParen = match.index + match[0].lastIndexOf('(');
    const closeParen = findMatchingParen(source, openParen);
    if (closeParen === -1) {
      continue;
    }
    const expression = source.slice(openParen + 1, closeParen);
    ranges.push(...collectStringLiterals(expression, openParen + 1));
  }
  return ranges;
}

function collectStringLiterals(source: string, offset: number): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  let index = 0;

  while (index < source.length) {
    const quote = source[index];
    if (quote !== "'" && quote !== '"' && quote !== '`') {
      index += 1;
      continue;
    }

    const start = index + 1;
    index += 1;
    let value = '';
    let escaped = false;
    let dynamicTemplate = false;

    while (index < source.length) {
      const char = source[index];
      if (escaped) {
        value += char;
        escaped = false;
        index += 1;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        index += 1;
        continue;
      }
      if (quote === '`' && char === '$' && source[index + 1] === '{') {
        dynamicTemplate = true;
      }
      if (char === quote) {
        if (!dynamicTemplate) {
          ranges.push({
            start: offset + start,
            end: offset + index,
            value,
          });
        }
        index += 1;
        break;
      }
      value += char;
      index += 1;
    }
  }

  return ranges;
}

function findMatchingParen(source: string, openParen: number): number {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let index = openParen; index < source.length; index += 1) {
    const char = source[index];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }

    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function lineColumnAt(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}
