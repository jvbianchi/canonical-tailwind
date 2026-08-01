#!/usr/bin/env node

import { createRequire } from 'node:module';
import process from 'node:process';
import { Command } from 'commander';
import pc from 'picocolors';
import { MAX_WORKERS, runCanonicalTailwind } from './index.js';
import type { CanonicalizeRunOptions, RunResult } from './types.js';

const packageJson = createRequire(import.meta.url)('../package.json') as {
  version: string;
};

type CliOptions = {
  css?: string;
  dryRun?: boolean;
  collapse?: boolean;
  rem?: string;
  jobs?: string;
  json?: boolean;
  verbose?: boolean;
};

const program = new Command();

program
  .name('canonical-tailwind')
  .description('Repo-wide Tailwind v4 canonical class converter.')
  .version(packageJson.version);

program
  .command('check')
  .argument('[path]', '.', 'file or directory to scan')
  .option('--css <file>', 'Tailwind CSS entrypoint')
  .option('--collapse', 'canonicalize whole class lists and collapse compatible utilities')
  .option('--rem <number>', 'root font size used by Tailwind canonicalization', '16')
  .option('--jobs <number>', `number of analysis workers to use (max ${MAX_WORKERS})`, '1')
  .option('--json', 'print JSON output')
  .option('--verbose', 'print skipped literals')
  .action(async (target: string, cliOptions: CliOptions) => {
    const result = await execute('check', target, cliOptions);
    printResult(result, { json: Boolean(cliOptions.json), dryRun: false });
    process.exitCode = result.replacements.length > 0 ? 1 : 0;
  });

program
  .command('fix')
  .argument('[path]', '.', 'file or directory to scan')
  .option('--css <file>', 'Tailwind CSS entrypoint')
  .option('--dry-run', 'show changes without writing files')
  .option('--collapse', 'canonicalize whole class lists and collapse compatible utilities')
  .option('--rem <number>', 'root font size used by Tailwind canonicalization', '16')
  .option('--jobs <number>', `number of analysis workers to use (max ${MAX_WORKERS})`, '1')
  .option('--json', 'print JSON output')
  .option('--verbose', 'print skipped literals')
  .action(async (target: string, cliOptions: CliOptions) => {
    const result = await execute('fix', target, cliOptions);
    printResult(result, {
      json: Boolean(cliOptions.json),
      dryRun: Boolean(cliOptions.dryRun),
    });
  });

try {
  await program.parseAsync(process.argv);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}

async function execute(command: 'check' | 'fix', target: string, cliOptions: CliOptions) {
  const rem = Number(cliOptions.rem ?? 16);
  if (!Number.isFinite(rem) || rem <= 0) {
    throw new Error('--rem must be a positive number.');
  }
  const jobs = Number(cliOptions.jobs ?? 1);
  if (!Number.isInteger(jobs) || jobs <= 0 || jobs > MAX_WORKERS) {
    throw new Error(`--jobs must be an integer between 1 and ${MAX_WORKERS}.`);
  }

  const options: CanonicalizeRunOptions = {
    cwd: process.cwd(),
    target,
    css: cliOptions.css,
    dryRun: Boolean(cliOptions.dryRun),
    collapse: Boolean(cliOptions.collapse),
    rem,
    jobs,
    verbose: Boolean(cliOptions.verbose),
  };

  return runCanonicalTailwind(command, options);
}

function printResult(result: RunResult, options: { json: boolean; dryRun: boolean }) {
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ...result,
          dryRun: options.dryRun,
        },
        null,
        2,
      ),
    );
    return;
  }

  const color = pc.createColors(process.stdout.isTTY && !process.env.NO_COLOR);
  console.log(`${color.dim('CSS:')} ${color.cyan(result.cssFile)}`);
  if (options.dryRun) {
    console.log(color.yellow('Dry run: no files were written.'));
  }
  console.log(`${color.dim('Scanned')} ${color.bold(String(result.filesScanned))} ${color.dim('files.')}`);

  if (result.replacements.length > 0) {
    console.log(
      `${color.green('Found')} ${color.bold(String(result.replacements.length))} replacement${result.replacements.length === 1 ? '' : 's'} in ${color.bold(String(result.filesChanged))} file${result.filesChanged === 1 ? '' : 's'}.`,
    );
    console.log('');

    for (const [file, replacements] of groupReplacementsByFile(result)) {
      console.log(`${color.cyan(file)} ${color.dim(`(${replacements.length})`)}`);
      for (const replacement of replacements) {
        console.log(`  ${color.dim(`L${replacement.line}:C${replacement.column}`)}`);
        for (const change of summarizeClassChanges(replacement.from, replacement.to)) {
          console.log(`    ${formatChange(change, color)}`);
        }
      }
      console.log('');
    }
  }

  if (result.skipped.length > 0) {
    for (const skipped of result.skipped) {
      console.log(`${color.cyan(skipped.file)}: ${color.yellow('skipped')} ${skipped.reason}`);
    }
  }

  console.log(
    `${color.bold(String(result.replacements.length))} replacements in ${color.bold(String(result.filesChanged))} files.`,
  );
}

function groupReplacementsByFile(
  result: RunResult,
): Array<[string, RunResult['replacements']]> {
  const groups = new Map<string, RunResult['replacements']>();
  for (const replacement of result.replacements) {
    const replacements = groups.get(replacement.file) ?? [];
    replacements.push(replacement);
    groups.set(replacement.file, replacements);
  }
  return Array.from(groups.entries()).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

function summarizeClassChanges(from: string, to: string): string[] {
  const fromTokens = from.trim().split(/\s+/).filter(Boolean);
  const toTokens = to.trim().split(/\s+/).filter(Boolean);

  if (fromTokens.length === toTokens.length) {
    const changed = fromTokens
      .map((fromToken, index) => [fromToken, toTokens[index]] as const)
      .filter(([fromToken, toToken]) => fromToken !== toToken);

    if (changed.length > 0) {
      return changed.map(([fromToken, toToken]) => `${fromToken} -> ${toToken}`);
    }
  }

  return [`- ${from}`, `+ ${to}`];
}

function formatChange(change: string, color: ReturnType<typeof pc.createColors>): string {
  const arrow = ' -> ';
  if (change.includes(arrow)) {
    const [from, to] = change.split(arrow);
    return `${color.red(from)} ${color.dim('->')} ${color.green(to ?? '')}`;
  }
  if (change.startsWith('- ')) {
    return color.red(change);
  }
  if (change.startsWith('+ ')) {
    return color.green(change);
  }
  return change;
}
