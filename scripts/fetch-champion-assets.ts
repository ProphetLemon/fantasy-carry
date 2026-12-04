// Downloads Data Dragon champion icons into public/champions/ (ADR 0010).
// Usage: node scripts/fetch-champion-assets.ts
import { fileURLToPath } from 'node:url';

import { runCli } from '../src/assets/cli.ts';

const outDir = fileURLToPath(new URL('../public/champions', import.meta.url));
process.exitCode = await runCli({ outDir });
