import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCanonicalTailwind } from '../src/index.js';
import type { CanonicalizeRunOptions } from '../src/types.js';

const temporaryDirectories = new Set<string>();

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    [...temporaryDirectories].map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
  temporaryDirectories.clear();
});

describe('runCanonicalTailwind', () => {
  it('reports dry-run replacements without writing files', async () => {
    const { cwd, files } = await createProject(['App.vue']);
    const sourceFile = files[0]!;
    const original = await fs.readFile(sourceFile, 'utf8');

    const result = await runCanonicalTailwind('fix', optionsFor(cwd, 1, true));

    await expect(fs.readFile(sourceFile, 'utf8')).resolves.toBe(original);
    expect(result.filesScanned).toBe(1);
    expect(result.filesChanged).toBe(1);
    expect(result.replacements).toEqual([
      expect.objectContaining({
        file: 'src/App.vue',
        from: 'overflow-ellipsis',
        to: 'text-ellipsis',
      }),
    ]);
  });

  it('writes changes atomically and preserves file permissions', async () => {
    const { cwd, files } = await createProject(['App.vue']);
    const sourceFile = files[0]!;
    await fs.chmod(sourceFile, 0o640);

    const result = await runCanonicalTailwind('fix', optionsFor(cwd));

    await expect(fs.readFile(sourceFile, 'utf8')).resolves.toContain('text-ellipsis');
    expect((await fs.stat(sourceFile)).mode & 0o777).toBe(0o640);
    expect(result.filesChanged).toBe(1);
    await expect(findTemporaryWrites(path.dirname(sourceFile))).resolves.toEqual([]);
  });

  it('is idempotent after writing canonical classes', async () => {
    const { cwd, files } = await createProject(['App.vue']);

    const first = await runCanonicalTailwind('fix', optionsFor(cwd));
    const outputAfterFirstRun = await fs.readFile(files[0]!, 'utf8');
    const second = await runCanonicalTailwind('fix', optionsFor(cwd));

    expect(first.filesChanged).toBe(1);
    expect(second.filesChanged).toBe(0);
    expect(second.replacements).toEqual([]);
    await expect(fs.readFile(files[0]!, 'utf8')).resolves.toBe(outputAfterFirstRun);
  });

  it('returns deterministic results for sequential and parallel analysis', async () => {
    const { cwd } = await createProject(['First.vue', 'Second.vue']);

    const sequential = await runCanonicalTailwind('check', optionsFor(cwd, 1));
    const parallel = await runCanonicalTailwind('check', optionsFor(cwd, 2));

    expect(parallel).toEqual(sequential);
    expect(parallel.replacements.map((replacement) => replacement.file)).toEqual([
      'src/First.vue',
      'src/Second.vue',
    ]);
  });

  it('does not modify any file when analysis fails', async () => {
    const { cwd, files } = await createProject(['First.vue', 'Second.vue']);
    const originals = await Promise.all(files.map((file) => fs.readFile(file, 'utf8')));
    const failingFile = files[1]!;
    const readFile = fs.readFile.bind(fs);

    vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => {
      if (path.resolve(String(args[0])) === failingFile) {
        throw new Error('Simulated read failure');
      }
      return readFile(...args);
    });

    await expect(runCanonicalTailwind('fix', optionsFor(cwd))).rejects.toThrow(
      'Simulated read failure',
    );
    await expect(Promise.all(files.map((file) => readFile(file, 'utf8')))).resolves.toEqual(
      originals,
    );
  });

  it('does not modify any file when preparing a write fails', async () => {
    const { cwd, files } = await createProject(['First.vue', 'Second.vue']);
    const originals = await Promise.all(files.map((file) => fs.readFile(file, 'utf8')));
    const open = fs.open.bind(fs);
    let temporaryWrites = 0;

    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      if (String(args[0]).includes('.canonical-tailwind-')) {
        temporaryWrites += 1;
        if (temporaryWrites === 2) throw new Error('Simulated write failure');
      }
      return open(...args);
    });

    await expect(runCanonicalTailwind('fix', optionsFor(cwd))).rejects.toThrow(
      'Simulated write failure',
    );
    await expect(Promise.all(files.map((file) => fs.readFile(file, 'utf8')))).resolves.toEqual(
      originals,
    );
    await expect(findTemporaryWrites(path.join(cwd, 'src'))).resolves.toEqual([]);
  });
});

async function createProject(fileNames: string[]): Promise<{
  cwd: string;
  files: string[];
}> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'canonical-tailwind-'));
  temporaryDirectories.add(cwd);
  await fs.mkdir(path.join(cwd, 'resources/css'), { recursive: true });
  await fs.mkdir(path.join(cwd, 'src'), { recursive: true });
  await fs.writeFile(
    path.join(cwd, 'resources/css/app.css'),
    '@tailwind utilities;\n',
  );

  const files = fileNames.map((fileName) => path.join(cwd, 'src', fileName));
  await Promise.all(
    files.map((file) =>
      fs.writeFile(
        file,
        '<template><div class="overflow-ellipsis"></div></template>\n',
      ),
    ),
  );

  return { cwd, files };
}

function optionsFor(
  cwd: string,
  jobs = 1,
  dryRun = false,
): CanonicalizeRunOptions {
  return {
    cwd,
    target: '.',
    dryRun,
    collapse: false,
    rem: 16,
    jobs,
    verbose: false,
  };
}

async function findTemporaryWrites(directory: string): Promise<string[]> {
  return (await fs.readdir(directory)).filter((file) =>
    file.includes('.canonical-tailwind-'),
  );
}
