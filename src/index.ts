import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  analyzeFileBatch,
  type AnalyzedFile,
  type WorkerFile,
  type WorkerPayload,
} from './analyze.js';
import { findCssFile, findTargetFiles } from './files.js';
import { loadDesignSystem } from './design-system.js';
import type { CanonicalizeRunOptions, RunResult } from './types.js';

export const MAX_WORKERS = 8;

type WorkerResult = {
  files: AnalyzedFile[];
};

type RunningWorker = {
  worker: Worker;
  result: Promise<WorkerResult>;
};

export async function runCanonicalTailwind(
  command: 'check' | 'fix',
  options: CanonicalizeRunOptions,
): Promise<RunResult> {
  const cssFile = await findCssFile(options.cwd, options.css);
  const files = await findTargetFiles(options.cwd, options.target);
  const results = await analyzeFiles(options, cssFile, files);
  results.sort((left, right) => left.index - right.index);

  if (command === 'fix' && !options.dryRun) {
    await writeChangesAtomically(results);
  }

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

async function analyzeFiles(
  options: CanonicalizeRunOptions,
  cssFile: string,
  files: string[],
): Promise<AnalyzedFile[]> {
  const requestedJobs = Number.isFinite(options.jobs) ? Math.trunc(options.jobs) : 1;
  const jobs = Math.min(Math.max(1, requestedJobs), MAX_WORKERS, files.length);
  if (jobs <= 1) {
    const designSystem = await loadDesignSystem(cssFile);
    return analyzeFileBatch(
      files.map((file, index) => ({ index, path: file })),
      options.cwd,
      designSystem,
      options,
    );
  }

  const chunks: WorkerFile[][] = Array.from({ length: jobs }, () => []);
  files.forEach((file, index) => {
    chunks[index % jobs]?.push({ index, path: file });
  });

  const workers: RunningWorker[] = [];
  try {
    for (const chunk of chunks.filter((candidate) => candidate.length > 0)) {
      workers.push(
        startWorker({
          cssFile,
          cwd: options.cwd,
          collapse: options.collapse,
          rem: options.rem,
          files: chunk,
        }),
      );
    }
  } catch (error) {
    await Promise.allSettled(workers.map(({ worker }) => worker.terminate()));
    await Promise.allSettled(workers.map(({ result }) => result));
    throw error;
  }

  try {
    const results = await Promise.all(workers.map(({ result }) => result));
    return results.flatMap((result) => result.files);
  } catch (error) {
    await Promise.allSettled(workers.map(({ worker }) => worker.terminate()));
    await Promise.allSettled(workers.map(({ result }) => result));
    throw error;
  }
}

async function writeChangesAtomically(results: AnalyzedFile[]): Promise<void> {
  const prepared: Array<{ destination: string; temporary: string }> = [];

  try {
    for (const result of results) {
      if (!result.changed || result.output === undefined) {
        continue;
      }

      const stat = await fs.stat(result.absoluteFile);
      const temporary = path.join(
        path.dirname(result.absoluteFile),
        `.canonical-tailwind-${process.pid}-${randomUUID()}.tmp`,
      );

      try {
        const handle = await fs.open(temporary, 'wx', stat.mode & 0o7777);
        try {
          await handle.writeFile(result.output, 'utf8');
          await handle.chmod(stat.mode & 0o7777);
        } finally {
          await handle.close();
        }
      } catch (error) {
        await fs.unlink(temporary).catch(() => undefined);
        throw error;
      }

      prepared.push({ destination: result.absoluteFile, temporary });
    }

    for (const file of prepared) {
      await fs.rename(file.temporary, file.destination);
    }
  } catch (error) {
    await Promise.allSettled(prepared.map(({ temporary }) => fs.unlink(temporary)));
    throw error;
  }
}

function startWorker(workerData: WorkerPayload): RunningWorker {
  const workerUrl = new URL(
    import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js',
    import.meta.url,
  );
  const worker = new Worker(workerUrl, { workerData });
  const result = new Promise<WorkerResult>((resolve, reject) => {
    let settled = false;

    worker.once('message', (message: WorkerResult) => {
      settled = true;
      resolve(message);
    });
    worker.once('error', (error) => {
      settled = true;
      reject(error);
    });
    worker.once('exit', (code) => {
      if (!settled) {
        reject(
          code === 0
            ? new Error('Worker stopped without returning a result.')
            : new Error(`Worker stopped with exit code ${code}.`),
        );
      }
    });
  });

  return { worker, result };
}
