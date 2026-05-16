import fs from 'node:fs/promises';
import path from 'node:path';
import { __unstable__loadDesignSystem } from '@tailwindcss/node';
import type { DesignSystem } from './types.js';

export async function loadDesignSystem(cssFile: string): Promise<DesignSystem> {
  const css = await fs.readFile(cssFile, 'utf8');
  const loaded = await __unstable__loadDesignSystem(css, {
    base: path.dirname(cssFile),
  });

  if (
    !loaded ||
    typeof (loaded as Partial<DesignSystem>).canonicalizeCandidates !== 'function'
  ) {
    throw new Error('Tailwind v4.1.15+ is required: canonicalizeCandidates is unavailable.');
  }

  return loaded as DesignSystem;
}
