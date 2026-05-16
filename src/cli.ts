import process from 'node:process';
import { Command } from 'commander';
import { runCanonicalTailwind } from './index.js';
import type { CanonicalizeRunOptions, RunResult } from './types.js';

type CliOptions = {
  css?: string;
  dryRun?: boolean;
  collapse?: boolean;
  rem?: string;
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

  const options: CanonicalizeRunOptions = {
    cwd: process.cwd(),
    target,
    css: cliOptions.css,
    dryRun: Boolean(cliOptions.dryRun),
    collapse: Boolean(cliOptions.collapse),
    rem,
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

  console.log(`CSS: ${result.cssFile}`);
  if (options.dryRun) {
    console.log('Dry run: no files were written.');
  }
  console.log(`Scanned ${result.filesScanned} files.`);

  if (result.replacements.length > 0) {
    console.log('Summary:');
    for (const [file, count] of summarizeByFile(result)) {
      console.log(`  ${file}: ${count} replacement${count === 1 ? '' : 's'}`);
    }
    console.log('Details:');
  }

  for (const replacement of result.replacements) {
    console.log(
      `${replacement.file}:${replacement.line}:${replacement.column} ${replacement.from} -> ${replacement.to}`,
    );
  }

  if (result.skipped.length > 0) {
    for (const skipped of result.skipped) {
      console.log(`${skipped.file}: skipped ${skipped.reason}`);
    }
  }

  console.log(
    `${result.replacements.length} replacements in ${result.filesChanged} files.`,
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
