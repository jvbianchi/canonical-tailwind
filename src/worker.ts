import { parentPort, workerData } from 'node:worker_threads';
import { analyzeFileBatch, type WorkerPayload } from './analyze.js';
import { loadDesignSystem } from './design-system.js';

const payload = workerData as WorkerPayload;
const designSystem = await loadDesignSystem(payload.cssFile);
const files = await analyzeFileBatch(
  payload.files,
  payload.cwd,
  designSystem,
  payload,
);

parentPort?.postMessage({ files });
