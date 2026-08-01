import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import packageJson from '../package.json' with { type: 'json' };

const cliFile = path.resolve(import.meta.dirname, '../src/cli.ts');
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe('CLI', () => {
  it('reports the package version', async () => {
    const result = await runCli(['--version'], process.cwd());

    expect(result).toEqual({
      code: 0,
      stdout: `${packageJson.version}\n`,
      stderr: '',
    });
  });

  it('rejects worker counts above the defensive limit', async () => {
    const result = await runCli(['check', '.', '--jobs', '9'], process.cwd());

    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('--jobs must be an integer between 1 and 8.');
  });

  it('prints clean JSON and uses the documented check exit code', async () => {
    const cwd = await createFixture();
    const result = await runCli(
      ['check', '.', '--css', 'app.css', '--json'],
      cwd,
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual(
      expect.objectContaining({
        cssFile: 'app.css',
        filesScanned: 1,
        filesChanged: 1,
        dryRun: false,
      }),
    );
  });

  it('does not write during a JSON dry run', async () => {
    const cwd = await createFixture();
    const sourceFile = path.join(cwd, 'src/App.vue');
    const original = await fs.readFile(sourceFile, 'utf8');
    const result = await runCli(
      ['fix', '.', '--css', 'app.css', '--dry-run', '--json'],
      cwd,
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout).dryRun).toBe(true);
    await expect(fs.readFile(sourceFile, 'utf8')).resolves.toBe(original);
  });
});

async function createFixture(): Promise<string> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'canonical-tailwind-cli-'));
  temporaryDirectories.push(cwd);
  await fs.mkdir(path.join(cwd, 'src'));
  await fs.writeFile(path.join(cwd, 'app.css'), '@tailwind utilities;\n');
  await fs.writeFile(
    path.join(cwd, 'src/App.vue'),
    '<template><div class="overflow-ellipsis"></div></template>\n',
  );
  return cwd;
}

function runCli(
  args: string[],
  cwd: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('bun', [cliFile, ...args], { cwd });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}
