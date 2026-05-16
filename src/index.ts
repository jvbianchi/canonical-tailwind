import fs from 'node:fs/promises';
import path from 'node:path';
import { findCssFile, findTargetFiles } from './files.js';
import { loadDesignSystem } from './design-system.js';
import { processSource } from './extract.js';
import type { CanonicalizeRunOptions, RunResult } from './types.js';

export async function runCanonicalTailwind(
  command: 'check' | 'fix',
  options: CanonicalizeRunOptions,
): Promise<RunResult> {
  const cssFile = await findCssFile(options.cwd, options.css);
  const designSystem = await loadDesignSystem(cssFile);
  const files = await findTargetFiles(options.cwd, options.target);
  const tokenCache = new Map<string, string>();
  const replacements = [];
  const skipped = [];
  let filesChanged = 0;

  for (const file of files) {
    const source = await fs.readFile(file, 'utf8');
    const result = processSource(source, path.relative(options.cwd, file), designSystem, {
      collapse: options.collapse,
      rem: options.rem,
      tokenCache,
    });

    if (result.replacements.length > 0) {
      filesChanged += 1;
      replacements.push(...result.replacements);
      if (command === 'fix' && !options.dryRun) {
        await fs.writeFile(file, result.output);
      }
    }

    if (options.verbose) {
      skipped.push(
        ...result.skipped.map((reason) => ({
          file: path.relative(options.cwd, file),
          reason,
        })),
      );
    }
  }

  return {
    cssFile: path.relative(options.cwd, cssFile),
    filesScanned: files.length,
    filesChanged,
    replacements,
    skipped,
  };
}
