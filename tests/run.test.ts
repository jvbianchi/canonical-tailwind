import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCanonicalTailwind } from '../src/index.js';

describe('runCanonicalTailwind', () => {
  it('reports dry-run replacements without writing files', async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'canonical-tailwind-'));
    await fs.mkdir(path.join(cwd, 'resources/css'), { recursive: true });
    await fs.mkdir(path.join(cwd, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(cwd, 'resources/css/app.css'),
      '@tailwind utilities;\n',
    );
    const sourceFile = path.join(cwd, 'src/App.vue');
    const original = '<template><div class="overflow-ellipsis"></div></template>';
    await fs.writeFile(sourceFile, original);

    const result = await runCanonicalTailwind('fix', {
      cwd,
      target: '.',
      dryRun: true,
      collapse: false,
      rem: 16,
      jobs: 1,
      json: false,
      verbose: false,
    });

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

  it('processes files in parallel worker threads', async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'canonical-tailwind-'));
    await fs.mkdir(path.join(cwd, 'resources/css'), { recursive: true });
    await fs.mkdir(path.join(cwd, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(cwd, 'resources/css/app.css'),
      '@tailwind utilities;\n',
    );
    await fs.writeFile(
      path.join(cwd, 'src/First.vue'),
      '<template><div class="overflow-ellipsis"></div></template>',
    );
    await fs.writeFile(
      path.join(cwd, 'src/Second.vue'),
      '<template><div class="overflow-ellipsis"></div></template>',
    );

    const result = await runCanonicalTailwind('fix', {
      cwd,
      target: '.',
      dryRun: true,
      collapse: false,
      rem: 16,
      jobs: 2,
      json: false,
      verbose: false,
    });

    expect(result.filesScanned).toBe(2);
    expect(result.filesChanged).toBe(2);
    expect(result.replacements.map((replacement) => replacement.file)).toEqual([
      'src/First.vue',
      'src/Second.vue',
    ]);
  });
});
