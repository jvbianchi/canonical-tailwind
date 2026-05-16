import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { findCssFile, findTargetFiles } from './files.js';
import { loadDesignSystem } from './design-system.js';
import { processSource } from './extract.js';
import type { CanonicalizeRunOptions, Replacement, RunResult } from './types.js';

type WorkerFile = {
  index: number;
  path: string;
};

type WorkerFileResult = {
  index: number;
  file: string;
  replacements: Replacement[];
  skipped: string[];
  changed: boolean;
};

type WorkerResult = {
  files: WorkerFileResult[];
};

export async function runCanonicalTailwind(
  command: 'check' | 'fix',
  options: CanonicalizeRunOptions,
): Promise<RunResult> {
  const cssFile = await findCssFile(options.cwd, options.css);
  const files = await findTargetFiles(options.cwd, options.target);
  const results = await processFiles(command, options, cssFile, files);
  results.sort((left, right) => left.index - right.index);

  const replacements = results.flatMap((result) => result.replacements);
  const skipped = options.verbose
    ? results.flatMap((result) =>
        result.skipped.map((reason) => ({
          file: result.file,
          reason,
        })),
      )
    : [];
  const filesChanged = results.filter((result) => result.changed).length;

  return {
    cssFile: path.relative(options.cwd, cssFile),
    filesScanned: files.length,
    filesChanged,
    replacements,
    skipped,
  };
}

async function processFiles(
  command: 'check' | 'fix',
  options: CanonicalizeRunOptions,
  cssFile: string,
  files: string[],
): Promise<WorkerFileResult[]> {
  const jobs = Math.min(options.jobs, files.length);
  if (jobs <= 1) {
    return processFilesSequentially(command, options, cssFile, files);
  }

  const chunks: WorkerFile[][] = Array.from({ length: jobs }, () => []);
  files.forEach((file, index) => {
    chunks[index % jobs]?.push({ index, path: file });
  });

  const results = await Promise.all(
    chunks.filter((chunk) => chunk.length > 0).map((chunk) =>
      runWorker({
        command,
        cssFile,
        cwd: options.cwd,
        dryRun: options.dryRun,
        collapse: options.collapse,
        rem: options.rem,
        files: chunk,
      }),
    ),
  );

  return results.flatMap((result) => result.files);
}

async function processFilesSequentially(
  command: 'check' | 'fix',
  options: CanonicalizeRunOptions,
  cssFile: string,
  files: string[],
): Promise<WorkerFileResult[]> {
  const designSystem = await loadDesignSystem(cssFile);
  const tokenCache = new Map<string, string>();
  const results: WorkerFileResult[] = [];

  for (const [index, file] of files.entries()) {
    const source = await fs.readFile(file, 'utf8');
    const relativeFile = path.relative(options.cwd, file);
    const result = processSource(source, relativeFile, designSystem, {
      collapse: options.collapse,
      rem: options.rem,
      tokenCache,
    });

    const changed = result.replacements.length > 0;
    if (changed && command === 'fix' && !options.dryRun) {
      await fs.writeFile(file, result.output);
    }

    results.push({
      index,
      file: relativeFile,
      replacements: result.replacements,
      skipped: result.skipped,
      changed,
    });
  }

  return results;
}

function runWorker(workerData: object): Promise<WorkerResult> {
  const workerUrl = new URL(
    import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js',
    import.meta.url,
  );

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, { workerData });
    worker.once('message', (message: WorkerResult) => {
      resolve(message);
    });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`Worker stopped with exit code ${code}.`));
      }
    });
  });
}
