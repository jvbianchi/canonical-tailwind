import MagicString from 'magic-string';
import type { DesignSystem, Replacement } from './types.js';

type LiteralRange = {
  start: number;
  end: number;
  value: string;
  raw?: string;
  quote?: "'" | '"' | '`';
};

type ProcessOptions = {
  collapse: boolean;
  rem: number;
  tokenCache?: Map<string, string>;
};

const CLASS_HELPERS = new Set(['clsx', 'cn', 'cva', 'tv', 'twMerge']);
const DEFAULT_CLASS_HELPER_MODULES = new Set(['clsx']);
const VUE_CLASS_PROPS = new Set([':class', 'v-bind:class', ':ui', 'v-bind:ui']);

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
  const lineStarts = collectLineStarts(source);

  const handleLiteral = (range: LiteralRange) => {
    const key = `${range.start}:${range.end}`;
    if (seen.has(key)) return;
    seen.add(key);

    const canonical = canonicalizeClassList(range.value, designSystem, options);
    if (canonical === null) {
      skipped.push('dynamic or non-class literal skipped');
      return;
    }
    if (canonical === range.value) return;

    const output = range.quote ? encodeStringContent(canonical, range.quote) : canonical;
    const input = range.raw ?? range.value;
    edits.overwrite(range.start, range.end, output);
    replacements.push({
      file,
      ...lineColumnAt(lineStarts, range.start),
      from: input,
      to: output,
    });
  };

  collectMarkupClassLiterals(source).forEach(handleLiteral);
  collectHelperCallLiterals(source).forEach(handleLiteral);

  return { output: edits.toString(), replacements, skipped };
}

function canonicalizeClassList(
  value: string,
  designSystem: DesignSystem,
  options: ProcessOptions,
): string | null {
  if (value.includes('${')) return null;

  const tokens = value.match(/\S+/g) ?? [];
  if (tokens.length === 0) return value;

  const canonicalTokens = options.collapse
    ? designSystem.canonicalizeCandidates(tokens, {
        rem: options.rem,
        collapse: true,
        logicalToPhysical: true,
      })
    : undefined;

  if (!canonicalTokens) {
    return value.replace(/\S+/g, (token) =>
      canonicalizeToken(token, designSystem, options),
    );
  }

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
  if (cached !== undefined) return cached;

  const canonical = designSystem.canonicalizeCandidates([token], { rem: options.rem })[0] ?? token;
  options.tokenCache?.set(token, canonical);
  return canonical;
}

/**
 * Scans markup tags instead of searching the entire file. This prevents examples,
 * snapshots, comments, and ordinary strings containing `class=` from being edited.
 */
function collectMarkupClassLiterals(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  let index = 0;
  let previousSignificant = '';

  while (index < source.length) {
    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      index = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('//', index) && isLikelyCodeComment(source, index)) {
      index = skipLineComment(source, index);
      continue;
    }
    if (source.startsWith('/*', index) && isLikelyCodeComment(source, index)) {
      index = skipBlockComment(source, index);
      continue;
    }
    const char = source[index];
    if ((char === "'" || char === '"' || char === '`') && isLikelyCodeString(source, index)) {
      index = skipQuoted(source, index, char);
      previousSignificant = 'literal';
      continue;
    }
    if (char === '/' && canStartRegex(previousSignificant)) {
      index = skipRegex(source, index);
      previousSignificant = 'literal';
      continue;
    }
    if (char !== '<' || !/[A-Za-z/]/.test(source[index + 1] ?? '')) {
      if (/\s/.test(char ?? '')) {
        index += 1;
      } else {
        const next = advanceCodeToken(source, index);
        index = next.index;
        previousSignificant = next.token;
      }
      continue;
    }

    const tagEnd = findTagEnd(source, index);
    if (tagEnd === -1) break;
    ranges.push(...collectTagAttributeLiterals(source, index, tagEnd));
    index = tagEnd + 1;
    previousSignificant = 'tag';
    continue;
  }

  return ranges;
}

function advanceCodeToken(source: string, index: number): { index: number; token: string } {
  if (/[A-Za-z_$]/.test(source[index] ?? '')) {
    const start = index;
    index += 1;
    while (/[\w$]/.test(source[index] ?? '')) index += 1;
    return { index, token: source.slice(start, index) };
  }
  return { index: index + 1, token: source[index] ?? '' };
}

function findTagEnd(source: string, start: number): number {
  let braceDepth = 0;
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === "'" || char === '"' || char === '`') {
      index = skipQuoted(source, index, char) - 1;
      continue;
    }
    if (source.startsWith('/*', index)) {
      index = skipBlockComment(source, index) - 1;
      continue;
    }
    if (char === '{') braceDepth += 1;
    else if (char === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (char === '>' && braceDepth === 0) return index;
  }
  return -1;
}

function collectTagAttributeLiterals(source: string, start: number, end: number): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  let index = start + 1;

  // Skip the tag name.
  if (source[index] === '/') index += 1;
  while (index < end && !/\s/.test(source[index] ?? '')) index += 1;

  while (index < end) {
    while (index < end && /[\s/]/.test(source[index] ?? '')) index += 1;
    const nameStart = index;
    while (index < end && !/[\s=]/.test(source[index] ?? '')) index += 1;
    const name = source.slice(nameStart, index);
    while (index < end && /\s/.test(source[index] ?? '')) index += 1;
    if (source[index] !== '=') continue;
    index += 1;
    while (index < end && /\s/.test(source[index] ?? '')) index += 1;

    const quote = source[index];
    if (quote === "'" || quote === '"') {
      const valueStart = index + 1;
      const valueEnd = skipQuoted(source, index, quote) - 1;
      if (valueEnd < valueStart) break;
      if (name === 'class' || name === 'className' || name === 'class:list') {
        ranges.push({ start: valueStart, end: valueEnd, value: source.slice(valueStart, valueEnd) });
      } else if (VUE_CLASS_PROPS.has(name)) {
        ranges.push(...collectStringLiterals(source.slice(valueStart, valueEnd), valueStart));
      }
      index = valueEnd + 1;
      continue;
    }

    if (source[index] === '{') {
      const close = findMatchingDelimiter(source, index, '{', '}');
      if (close === -1 || close > end) break;
      if (
        name === 'class' ||
        name === 'className' ||
        name === 'class:list' ||
        VUE_CLASS_PROPS.has(name)
      ) {
        ranges.push(...collectStringLiterals(source.slice(index + 1, close), index + 1));
      }
      index = close + 1;
    }
  }
  return ranges;
}

function collectHelperCallLiterals(source: string): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  const helperBindings = collectImportedClassHelperBindings(source);
  if (helperBindings.size === 0) return ranges;
  let index = 0;
  let previousSignificant = '';

  while (index < source.length) {
    if (source.startsWith('//', index)) {
      index = skipLineComment(source, index);
      continue;
    }
    if (source.startsWith('/*', index)) {
      index = skipBlockComment(source, index);
      continue;
    }
    const char = source[index];
    if (char === "'" || char === '"' || char === '`') {
      index = skipQuoted(source, index, char);
      previousSignificant = 'literal';
      continue;
    }
    if (char === '/' && canStartRegex(previousSignificant)) {
      index = skipRegex(source, index);
      previousSignificant = 'literal';
      continue;
    }
    if (!/[A-Za-z_$]/.test(char ?? '')) {
      if (!/\s/.test(char ?? '')) previousSignificant = char ?? '';
      index += 1;
      continue;
    }

    const nameStart = index;
    index += 1;
    while (/[\w$]/.test(source[index] ?? '')) index += 1;
    const name = source.slice(nameStart, index);
    let openParen = index;
    while (/\s/.test(source[openParen] ?? '')) openParen += 1;
    const previousChar = previousNonWhitespace(source, nameStart - 1);
    const previousWord = previousIdentifier(source, nameStart - 1);

    if (
      helperBindings.has(name) &&
      source[openParen] === '(' &&
      previousChar !== '.' &&
      previousWord !== 'function' &&
      previousWord !== 'class'
    ) {
      const closeParen = findMatchingDelimiter(source, openParen, '(', ')');
      if (closeParen !== -1) {
        ranges.push(...collectStringLiterals(source.slice(openParen + 1, closeParen), openParen + 1));
        index = closeParen + 1;
        previousSignificant = ')';
        continue;
      }
    }
    previousSignificant = name;
  }
  return ranges;
}

function collectImportedClassHelperBindings(source: string): Set<string> {
  const bindings = new Set<string>();
  const code = maskComments(source);
  const importPattern = /(?:^|\n)\s*import\s+(?!["'])([^;]*?)\s+from\s+(["'])([^"']+)\2\s*;?/g;

  for (const match of code.matchAll(importPattern)) {
    const clause = match[1]?.trim() ?? '';
    const moduleName = match[3] ?? '';
    if (/^type\b/.test(clause)) continue;
    const named = clause.match(/\{([\s\S]*?)\}/)?.[1] ?? '';

    for (const specifier of named.split(',')) {
      if (/^\s*type\b/.test(specifier)) continue;
      const [imported, local] = specifier
        .trim()
        .split(/\s+as\s+/);
      if (imported && CLASS_HELPERS.has(imported)) {
        bindings.add(local || imported);
      }
    }

    const defaultBinding = clause.split(',')[0]?.trim() ?? '';
    if (
      /^[A-Za-z_$][\w$]*$/.test(defaultBinding) &&
      (DEFAULT_CLASS_HELPER_MODULES.has(moduleName) || CLASS_HELPERS.has(defaultBinding))
    ) {
      bindings.add(defaultBinding);
    }
  }

  const bindingScope = maskCommentsAndLiterals(maskStaticImports(source));
  for (const binding of bindings) {
    if (
      hasLocalShadowing(bindingScope, binding) ||
      hasNonCallIdentifierUse(bindingScope, binding)
    ) {
      bindings.delete(binding);
    }
  }

  return bindings;
}

function hasLocalShadowing(source: string, binding: string): boolean {
  const name = escapeRegExp(binding);
  return [
    new RegExp(`\\b(?:class|function)\\s+${name}\\b`),
    new RegExp(`\\b(?:const|let|var)\\s+[^;\\n=]*\\b${name}\\b`),
    new RegExp(`\\bfunction(?:\\s+[A-Za-z_$][\\w$]*)?\\s*\\([^)]*\\b${name}\\b`),
    new RegExp(`\\bcatch\\s*\\([^)]*\\b${name}\\b`),
    new RegExp(`(?:\\([^)]*\\b${name}\\b[^)]*\\)|\\b${name}\\b)\\s*=>`),
    new RegExp(`\\b[A-Za-z_$][\\w$]*\\s*\\([^)]*\\b${name}\\b[^)]*\\)\\s*\\{`),
  ].some((pattern) => pattern.test(source));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasNonCallIdentifierUse(source: string, binding: string): boolean {
  const pattern = new RegExp(`\\b${escapeRegExp(binding)}\\b`, 'g');
  for (const match of source.matchAll(pattern)) {
    const end = (match.index ?? 0) + binding.length;
    if (nextNonWhitespace(source, end) !== '(') return true;
  }
  return false;
}

function maskStaticImports(source: string): string {
  return source.replace(
    /(?:^|\n)\s*import\s+(?!["'])([^;]*?)\s+from\s+(["'])([^"']+)\2\s*;?/g,
    (statement) => statement.replace(/[^\n]/g, ' '),
  );
}

function maskComments(source: string): string {
  const output = source.split('');
  let index = 0;

  while (index < source.length) {
    const quote = source[index];
    if (quote === "'" || quote === '"' || quote === '`') {
      index = skipQuoted(source, index, quote);
      continue;
    }
    if (source.startsWith('//', index)) {
      const end = skipLineComment(source, index);
      for (let cursor = index; cursor < end; cursor += 1) {
        if (output[cursor] !== '\n') output[cursor] = ' ';
      }
      index = end;
      continue;
    }
    if (source.startsWith('/*', index)) {
      const end = skipBlockComment(source, index);
      for (let cursor = index; cursor < end; cursor += 1) {
        if (output[cursor] !== '\n') output[cursor] = ' ';
      }
      index = end;
      continue;
    }
    index += 1;
  }

  return output.join('');
}

function maskCommentsAndLiterals(source: string): string {
  const output = source.split('');
  let index = 0;
  let previousSignificant = '';

  while (index < source.length) {
    let end = index;
    if (source.startsWith('//', index)) end = skipLineComment(source, index);
    else if (source.startsWith('/*', index)) end = skipBlockComment(source, index);
    else {
      const char = source[index];
      if (char === "'" || char === '"' || char === '`') {
        end = skipQuoted(source, index, char);
      } else if (char === '/' && canStartRegex(previousSignificant)) {
        end = skipRegex(source, index);
      } else if (/\s/.test(char ?? '')) {
        index += 1;
        continue;
      } else {
        const next = advanceCodeToken(source, index);
        index = next.index;
        previousSignificant = next.token;
        continue;
      }
    }

    for (let cursor = index; cursor < end; cursor += 1) {
      if (output[cursor] !== '\n') output[cursor] = ' ';
    }
    index = end;
    previousSignificant = 'literal';
  }

  return output.join('');
}

function collectStringLiterals(source: string, offset: number): LiteralRange[] {
  const ranges: LiteralRange[] = [];
  let index = 0;
  let previousSignificant = '';

  while (index < source.length) {
    if (source.startsWith('//', index)) {
      index = skipLineComment(source, index);
      continue;
    }
    if (source.startsWith('/*', index)) {
      index = skipBlockComment(source, index);
      continue;
    }
    const quote = source[index];
    if (quote !== "'" && quote !== '"' && quote !== '`') {
      if (quote === '/' && canStartRegex(previousSignificant)) {
        index = skipRegex(source, index);
        previousSignificant = 'literal';
      } else {
        if (/\s/.test(quote ?? '')) {
          index += 1;
        } else {
          const next = advanceCodeToken(source, index);
          index = next.index;
          previousSignificant = next.token;
        }
      }
      continue;
    }

    const endAfterQuote = skipQuoted(source, index, quote);
    if (endAfterQuote <= index + 1) break;
    const raw = source.slice(index + 1, endAfterQuote - 1);
    if (quote !== '`' || !containsUnescapedTemplateExpression(raw)) {
      ranges.push({
        start: offset + index + 1,
        end: offset + endAfterQuote - 1,
        value: decodeStringContent(raw),
        raw,
        quote,
      });
    }
    index = endAfterQuote;
    previousSignificant = 'literal';
  }
  return ranges;
}

function findMatchingDelimiter(
  source: string,
  openIndex: number,
  open: '(' | '{',
  close: ')' | '}',
): number {
  let depth = 0;
  let previousSignificant = '';

  for (let index = openIndex; index < source.length; index += 1) {
    if (source.startsWith('//', index)) {
      index = skipLineComment(source, index) - 1;
      continue;
    }
    if (source.startsWith('/*', index)) {
      index = skipBlockComment(source, index) - 1;
      continue;
    }
    const char = source[index];
    if (char === "'" || char === '"' || char === '`') {
      index = skipQuoted(source, index, char) - 1;
      previousSignificant = 'literal';
      continue;
    }
    if (char === '/' && canStartRegex(previousSignificant)) {
      index = skipRegex(source, index) - 1;
      previousSignificant = 'literal';
      continue;
    }
    if (/[A-Za-z_$]/.test(char ?? '')) {
      const next = advanceCodeToken(source, index);
      index = next.index - 1;
      previousSignificant = next.token;
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
    if (!/\s/.test(char ?? '')) previousSignificant = char ?? '';
  }
  return -1;
}

function skipQuoted(source: string, start: number, quote: "'" | '"' | '`'): number {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === '\\') {
      index += 1;
      continue;
    }
    if (source[index] === quote) return index + 1;
  }
  return source.length;
}

function skipLineComment(source: string, start: number): number {
  const end = source.indexOf('\n', start + 2);
  return end === -1 ? source.length : end + 1;
}

function skipBlockComment(source: string, start: number): number {
  const end = source.indexOf('*/', start + 2);
  return end === -1 ? source.length : end + 2;
}

function skipRegex(source: string, start: number): number {
  let inCharacterClass = false;
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === '\\') {
      index += 1;
      continue;
    }
    if (source[index] === '[') inCharacterClass = true;
    else if (source[index] === ']') inCharacterClass = false;
    else if (source[index] === '/' && !inCharacterClass) {
      index += 1;
      while (/[A-Za-z]/.test(source[index] ?? '')) index += 1;
      return index;
    }
    if (source[index] === '\n') return index;
  }
  return source.length;
}

function canStartRegex(previous: string): boolean {
  return (
    previous === '' ||
    /[=([{!,:;?&|+*%^~<>-]/.test(previous) ||
    /^(?:await|case|delete|do|else|in|instanceof|of|return|throw|typeof|void|yield)$/.test(
      previous,
    )
  );
}

function previousNonWhitespace(source: string, index: number): string {
  while (index >= 0 && /\s/.test(source[index] ?? '')) index -= 1;
  return source[index] ?? '';
}

function nextNonWhitespace(source: string, index: number): string {
  while (index < source.length && /\s/.test(source[index] ?? '')) index += 1;
  return source[index] ?? '';
}

function previousIdentifier(source: string, index: number): string {
  while (index >= 0 && /\s/.test(source[index] ?? '')) index -= 1;
  const end = index + 1;
  while (index >= 0 && /[\w$]/.test(source[index] ?? '')) index -= 1;
  return source.slice(index + 1, end);
}

function isLikelyCodeString(source: string, index: number): boolean {
  const previous = previousNonWhitespace(source, index - 1);
  const word = previousIdentifier(source, index - 1);
  return previous === '' || /[=([{,:;!?&|+*%^~<>-]/.test(previous) || word === 'return';
}

function isLikelyCodeComment(source: string, index: number): boolean {
  const lineStart = source.lastIndexOf('\n', index - 1) + 1;
  if (source.slice(lineStart, index).trim() === '') return true;
  const previous = previousNonWhitespace(source, index - 1);
  return /[;{}()[\],]/.test(previous);
}

function containsUnescapedTemplateExpression(raw: string): boolean {
  for (let index = 0; index < raw.length - 1; index += 1) {
    if (raw[index] !== '$' || raw[index + 1] !== '{') continue;
    let backslashes = 0;
    for (let cursor = index - 1; cursor >= 0 && raw[cursor] === '\\'; cursor -= 1) backslashes += 1;
    if (backslashes % 2 === 0) return true;
  }
  return false;
}

function decodeStringContent(raw: string): string {
  return raw.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([1-7][0-7]{0,2})|\r?\n|(.))/gs,
    (match, codePoint: string | undefined, unicode: string | undefined, hex: string | undefined, octal: string | undefined, escaped: string | undefined) => {
      if (codePoint) return String.fromCodePoint(Number.parseInt(codePoint, 16));
      if (unicode) return String.fromCharCode(Number.parseInt(unicode, 16));
      if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
      if (octal) return String.fromCharCode(Number.parseInt(octal, 8));
      if (/^\\\r?\n$/.test(match)) return '';
      return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' } as Record<string, string>)[escaped ?? ''] ?? escaped ?? '';
    },
  );
}

function encodeStringContent(value: string, quote: "'" | '"' | '`'): string {
  let output = value
    .replace(/\\/g, '\\\\')
    .replace(/\0/g, '\\x00')
    .replace(/\x08/g, '\\b')
    .replace(/\f/g, '\\f')
    .replace(/\v/g, '\\v')
    .replace(/[\x01-\x07\x0e-\x1f]/g, (character) =>
      `\\x${character.charCodeAt(0).toString(16).padStart(2, '0')}`,
    )
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  output = output.replace(new RegExp(`\\${quote}`, 'g'), `\\${quote}`);
  if (quote === '`') output = output.replace(/\$\{/g, '\\${');
  return output;
}

function collectLineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') starts.push(index + 1);
  }
  return starts;
}

function lineColumnAt(lineStarts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((lineStarts[middle] ?? 0) <= offset) low = middle + 1;
    else high = middle;
  }
  const lineIndex = Math.max(0, low - 1);
  return {
    line: lineIndex + 1,
    column: offset - (lineStarts[lineIndex] ?? 0) + 1,
  };
}
