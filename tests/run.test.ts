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
});
