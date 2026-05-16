export type CommandName = 'check' | 'fix';

export type CanonicalizeRunOptions = {
  cwd: string;
  target: string;
  css?: string;
  dryRun: boolean;
  collapse: boolean;
  rem: number;
  jobs: number;
  json: boolean;
  verbose: boolean;
};

export type Replacement = {
  file: string;
  line: number;
  column: number;
  from: string;
  to: string;
};

export type FileResult = {
  file: string;
  replacements: Replacement[];
  skipped: string[];
  changed: boolean;
};

export type RunResult = {
  cssFile: string;
  filesScanned: number;
  filesChanged: number;
  replacements: Replacement[];
  skipped: Array<{ file: string; reason: string }>;
};

export type DesignSystem = {
  canonicalizeCandidates: (
    candidates: string[],
    options?: { rem?: number; collapse?: boolean; logicalToPhysical?: boolean },
  ) => string[];
};
