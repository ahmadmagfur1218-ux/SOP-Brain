import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();

console.log('1/2 Building frontend bundle (dist/)...');
execSync('npm run build', { stdio: 'inherit', cwd: rootDir });

console.log('2/2 Bundling Node.js 20 cPanel startup file (server.cjs)...');
await build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  outfile: path.join(rootDir, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const stat = fs.statSync(path.join(rootDir, 'server.cjs'));
console.log(`Done! Generated server.cjs (${(stat.size / 1024).toFixed(1)} KB) and dist/.`);
console.log('Upload dist/, server.cjs, package.json, package-lock.json, and firebase-applet-config.json to cPanel.');
