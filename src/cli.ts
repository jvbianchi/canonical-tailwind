#!/usr/bin/env node

import process from 'node:process';
import os from 'node:os';
import { Command } from 'commander';
import pc from 'picocolors';
import { runCanonicalTailwind } from './index.js';
import type { CanonicalizeRunOptions, RunResult } from './types.js';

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
  .version('0.1.0');

program
  .command('check')
  .argument('[path]', '.', 'file or directory to scan')
  .option('--css <file>', 'Tailwind CSS entrypoint')
  .option('--collapse', 'canonicalize whole class lists and collapse compatible utilities')
  .option('--rem <number>', 'root font size used by Tailwind canonicalization', '16')
  .option('--jobs <number>', 'number of worker threads to use', String(os.availableParallelism()))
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
  .option('--jobs <number>', 'number of worker threads to use', String(os.availableParallelism()))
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
  const jobs = Number(cliOptions.jobs ?? os.availableParallelism());
  if (!Number.isInteger(jobs) || jobs <= 0) {
    throw new Error('--jobs must be a positive integer.');
  }

  const options: CanonicalizeRunOptions = {
    cwd: process.cwd(),
    target,
    css: cliOptions.css,
    dryRun: Boolean(cliOptions.dryRun),
    collapse: Boolean(cliOptions.collapse),
    rem,
    jobs,
    json: Boolean(cliOptions.json),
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

    for (const [file, count] of summarizeByFile(result)) {
      console.log(`${color.cyan(file)} ${color.dim(`(${count})`)}`);
      for (const replacement of result.replacements.filter(
        (item) => item.file === file,
      )) {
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

function summarizeByFile(result: RunResult): Array<[string, number]> {
  const summary = new Map<string, number>();
  for (const replacement of result.replacements) {
    summary.set(replacement.file, (summary.get(replacement.file) ?? 0) + 1);
  }
  return Array.from(summary.entries()).sort(([left], [right]) =>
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
