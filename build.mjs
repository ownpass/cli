import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

// One script with everything in it, then a copy of this Node binary with that script inside (no Node needed to run it).
await build({
    entryPoints: ['src/main.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node26',
    outfile: 'dist/ownpass.cjs',
});
writeFileSync('dist/sea.json', JSON.stringify({ main: 'dist/ownpass.cjs', output: 'dist/ownpass', disableExperimentalSEAWarning: true }));
// Removed first: an agent that is still running keeps the old file busy, and writing over it fails.
rmSync('dist/ownpass', { force: true });
execFileSync(process.execPath, ['--build-sea', 'dist/sea.json'], { stdio: 'inherit' });
