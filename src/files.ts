import fs from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import ignore from 'ignore';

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
  const stat = await fs.lstat(absoluteTarget);

  if (stat.isSymbolicLink()) {
    throw new Error(`Target must not be a symbolic link: ${absoluteTarget}`);
  }

  if (stat.isFile()) {
    return [absoluteTarget];
  }

  if (!stat.isDirectory()) {
    throw new Error(`Target must be a file or directory: ${absoluteTarget}`);
  }

  const patterns = FILE_EXTENSIONS.map((extension) => `**/*.${extension}`);
  const entries = await findSafeFiles(patterns, absoluteTarget, cwd);

  return entries.sort();
}

export async function findCssFile(cwd: string, explicitCss?: string): Promise<string> {
  if (explicitCss) {
    const cssFile = path.resolve(cwd, explicitCss);
    const stat = await fs.stat(cssFile);
    if (!stat.isFile()) {
      throw new Error(`CSS entrypoint must be a file: ${cssFile}`);
    }
    return cssFile;
  }

  const cssFiles = await findSafeFiles('**/*.css', cwd, cwd);
  const candidates: string[] = [];

  for (const cssFile of cssFiles.sort()) {
    const content = await fs.readFile(cssFile, 'utf8');
    if (isTailwindEntrypoint(content)) {
      candidates.push(cssFile);
    }
  }

  if (candidates.length === 1) {
    return candidates[0]!;
  }

  if (candidates.length > 1) {
    const candidateList = candidates
      .map((candidate) => `  - ${path.relative(cwd, candidate)}`)
      .join('\n');
    throw new Error(
      `Multiple Tailwind CSS entrypoints found. Pass one with --css <file>:\n${candidateList}`,
    );
  }

  throw new Error(
    'Could not autodetect a Tailwind CSS entrypoint. Pass one with --css <file>.',
  );
}

async function findSafeFiles(
  patterns: string | string[],
  searchRoot: string,
  cwd: string,
): Promise<string[]> {
  const absoluteRoot = path.resolve(searchRoot);
  const realRoot = await fs.realpath(absoluteRoot);
  const gitignoreRoot = isPathWithin(path.resolve(cwd), absoluteRoot)
    ? path.resolve(cwd)
    : absoluteRoot;
  const gitignore = await loadGitignore(gitignoreRoot);

  const entries = await fg(patterns, {
    cwd: absoluteRoot,
    absolute: true,
    onlyFiles: true,
    dot: true,
    followSymbolicLinks: false,
    ignore: IGNORE_PATTERNS,
  });

  const safeEntries = await Promise.all(entries.map(async (entry) => {
    const relativeToGitignore = toPosix(path.relative(gitignoreRoot, entry));
    if (
      relativeToGitignore &&
      !relativeToGitignore.startsWith('../') &&
      gitignore.ignores(relativeToGitignore)
    ) {
      return null;
    }

    const entryStat = await fs.lstat(entry);
    if (entryStat.isSymbolicLink()) {
      return null;
    }

    const realEntry = await fs.realpath(entry);
    if (!isPathWithin(realRoot, realEntry)) {
      return null;
    }

    return entry;
  }));

  return safeEntries.filter((entry): entry is string => entry !== null);
}

async function loadGitignore(root: string): Promise<ReturnType<typeof ignore>> {
  const matcher = ignore();
  try {
    matcher.add(await fs.readFile(path.join(root, '.gitignore'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  return matcher;
}

function isTailwindEntrypoint(source: string): boolean {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  return (
    /(?:^|[;{}\r\n])\s*@import\s+(?:url\(\s*)?["']tailwindcss(?:\/[^"']*)?["']/.test(
      withoutComments,
    ) ||
    /(?:^|[;{}\r\n])\s*@tailwind\s+(?:base|components|utilities)\b/.test(
      withoutComments,
    )
  );
}

function isPathWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}
