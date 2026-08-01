import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findCssFile, findTargetFiles } from '../src/files.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('findTargetFiles', () => {
  it('respects the root .gitignore while including supported dot directories', async () => {
    const cwd = await createTemporaryDirectory();
    await write(cwd, '.gitignore', 'ignored.ts\n');
    await write(cwd, 'ignored.ts', 'export const ignored = true;\n');
    await write(cwd, '.storybook/Story.tsx', 'export const Story = () => null;\n');

    const files = await findTargetFiles(cwd, '.');

    expect(files.map((file) => path.relative(cwd, file))).toEqual(['.storybook/Story.tsx']);
  });

  it('does not traverse directory symlinks', async () => {
    const root = await createTemporaryDirectory();
    const target = path.join(root, 'target');
    const outside = path.join(root, 'outside');
    await write(outside, 'outside.ts', 'export const outside = true;\n');
    await fs.mkdir(target, { recursive: true });
    await fs.symlink(outside, path.join(target, 'linked'));
    await fs.symlink(outside, path.join(root, 'target-link'));

    await expect(findTargetFiles(root, 'target')).resolves.toEqual([]);
    await expect(findTargetFiles(root, 'target-link')).rejects.toThrow(
      'Target must not be a symbolic link',
    );
  });
});

describe('findCssFile', () => {
  it('ignores Tailwind directives inside comments', async () => {
    const cwd = await createTemporaryDirectory();
    await write(cwd, 'comment.css', '/* @import "tailwindcss"; */\n');
    await write(cwd, 'string.css', '.example { content: \'@tailwind utilities\'; }\n');
    await write(cwd, 'app.css', '@import "tailwindcss";\n');

    await expect(findCssFile(cwd)).resolves.toBe(path.join(cwd, 'app.css'));
  });

  it('requires an explicit selection when multiple entrypoints exist', async () => {
    const cwd = await createTemporaryDirectory();
    await write(cwd, 'admin.css', '@import "tailwindcss";\n');
    await write(cwd, 'app.css', '@tailwind utilities;\n');

    await expect(findCssFile(cwd)).rejects.toThrow(
      'Multiple Tailwind CSS entrypoints found. Pass one with --css <file>:\n' +
        '  - admin.css\n' +
        '  - app.css',
    );
  });

  it('accepts an explicitly selected CSS file', async () => {
    const cwd = await createTemporaryDirectory();
    await write(cwd, 'admin.css', '@import "tailwindcss";\n');
    await write(cwd, 'app.css', '@import "tailwindcss";\n');

    await expect(findCssFile(cwd, 'app.css')).resolves.toBe(path.join(cwd, 'app.css'));
  });
});

async function createTemporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'canonical-tailwind-files-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function write(root: string, relativePath: string, contents: string): Promise<void> {
  const file = path.join(root, relativePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
}
