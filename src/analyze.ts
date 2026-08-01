import fs from 'node:fs/promises';
import path from 'node:path';
import { processSource } from './extract.js';
import type {
  CanonicalizeRunOptions,
  DesignSystem,
  Replacement,
} from './types.js';

export type WorkerFile = {
  index: number;
  path: string;
};

export type AnalyzedFile = {
  index: number;
  absoluteFile: string;
  file: string;
  replacements: Replacement[];
  skipped: string[];
  changed: boolean;
  output?: string;
};

export type WorkerPayload = {
  cssFile: string;
  cwd: string;
  collapse: boolean;
  rem: number;
  files: WorkerFile[];
};

export async function analyzeFileBatch(
  files: WorkerFile[],
  cwd: string,
  designSystem: DesignSystem,
  options: Pick<CanonicalizeRunOptions, 'collapse' | 'rem'>,
): Promise<AnalyzedFile[]> {
  const tokenCache = new Map<string, string>();
  const results: AnalyzedFile[] = [];

  for (const file of files) {
    const source = await fs.readFile(file.path, 'utf8');
    const relativeFile = path.relative(cwd, file.path);
    const result = processSource(source, relativeFile, designSystem, {
      collapse: options.collapse,
      rem: options.rem,
      tokenCache,
    });
    const changed = result.replacements.length > 0;

    results.push({
      index: file.index,
      absoluteFile: file.path,
      file: relativeFile,
      replacements: result.replacements,
      skipped: result.skipped,
      changed,
      output: changed ? result.output : undefined,
    });
  }

  return results;
}
