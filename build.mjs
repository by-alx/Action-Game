import { context, build } from 'esbuild';
import { cp } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const watch = process.argv.includes('--watch');
const client = { entryPoints: ['src/client/main.ts'], bundle: true, minify: !watch, outfile: 'dist/public/app.js', target: 'es2022', logLevel: 'info' };
const server = { entryPoints: ['src/server/index.ts'], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: 'dist/server.js', logLevel: 'info' };

await Promise.all([build(client), build(server), cp('public', 'dist/public', { recursive: true })]);
if (watch) {
  // Static files in public/ are copied once; restart dev after changing them.
  for (const options of [client, server]) await (await context(options)).watch();
  spawn(process.execPath, ['--watch', 'dist/server.js'], { stdio: 'inherit' });
}
