import fs from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';

const FILE_EXTENSIONS = ['vue', 'html', 'jsx', 'tsx', 'js', 'ts', 'svelte', 'astro'];

const IGNORE_PATTERNS = [
  '**/.git/**',
  '**/node_modules/**',
  '**/vendor/**',
  '**/storage/**',
  '**/public/build/**',
  '**/dist/**',
  '**/coverage/**',
  '**/*.lock',
  '**/bun.lock',
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
];

export async function findTargetFiles(cwd: string, target: string): Promise<string[]> {
  const absoluteTarget = path.resolve(cwd, target);
  const stat = await fs.stat(absoluteTarget);

  if (stat.isFile()) {
    return [absoluteTarget];
  }

  const patterns = FILE_EXTENSIONS.map((extension) => `**/*.${extension}`);
  const entries = await fg(patterns, {
    cwd: absoluteTarget,
    absolute: true,
    onlyFiles: true,
    ignore: IGNORE_PATTERNS,
  });

  return entries.sort();
}

export async function findCssFile(cwd: string, explicitCss?: string): Promise<string> {
  if (explicitCss) {
    const cssFile = path.resolve(cwd, explicitCss);
    await fs.access(cssFile);
    return cssFile;
  }

  const cssFiles = await fg('**/*.css', {
    cwd,
    absolute: true,
    onlyFiles: true,
    ignore: IGNORE_PATTERNS,
  });

  for (const cssFile of cssFiles.sort()) {
    const content = await fs.readFile(cssFile, 'utf8');
    if (content.includes('@import') && content.includes('tailwindcss')) {
      return cssFile;
    }
    if (content.includes('@tailwind')) {
      return cssFile;
    }
  }

  throw new Error(
    'Could not autodetect a Tailwind CSS entrypoint. Pass one with --css <file>.',
  );
}
