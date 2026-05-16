import fs from 'node:fs/promises';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { loadDesignSystem } from './design-system.js';
import { processSource } from './extract.js';
import type { Replacement } from './types.js';

type WorkerFile = {
  index: number;
  path: string;
};

type WorkerPayload = {
  command: 'check' | 'fix';
  cssFile: string;
  cwd: string;
  dryRun: boolean;
  collapse: boolean;
  rem: number;
  files: WorkerFile[];
};

type WorkerFileResult = {
  index: number;
  file: string;
  replacements: Replacement[];
  skipped: string[];
  changed: boolean;
};

const payload = workerData as WorkerPayload;
const designSystem = await loadDesignSystem(payload.cssFile);
const tokenCache = new Map<string, string>();
const files: WorkerFileResult[] = [];

for (const file of payload.files) {
  const source = await fs.readFile(file.path, 'utf8');
  const relativeFile = path.relative(payload.cwd, file.path);
  const result = processSource(source, relativeFile, designSystem, {
    collapse: payload.collapse,
    rem: payload.rem,
    tokenCache,
  });

  const changed = result.replacements.length > 0;
  if (changed && payload.command === 'fix' && !payload.dryRun) {
    await fs.writeFile(file.path, result.output);
  }

  files.push({
    index: file.index,
    file: relativeFile,
    replacements: result.replacements,
    skipped: result.skipped,
    changed,
  });
}

parentPort?.postMessage({ files });
