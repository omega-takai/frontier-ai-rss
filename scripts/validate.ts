import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePublicDirectory } from './lib/validate-feeds.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

async function main(): Promise<void> {
  const pubDir = process.argv[2] ? resolve(process.argv[2]) : join(ROOT_DIR, 'public');
  await validatePublicDirectory(pubDir);
}

main().catch((err: unknown) => {
  console.error('[validate] Validation failed:', err);
  process.exitCode = 1;
});
