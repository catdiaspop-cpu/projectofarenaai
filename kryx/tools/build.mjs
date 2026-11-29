// KRYX Static Site & Library Builder for GitHub Pages (zero external bundler dependencies)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function copyDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function measureDir(dir) {
  let bytes = 0;
  let files = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = measureDir(p);
      bytes += sub.bytes;
      files += sub.files;
    } else {
      bytes += fs.statSync(p).size;
      files++;
    }
  }
  return { bytes, files };
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

// 1. Copy KRYX library source tree & TypeScript declarations into dist/
copyDir(path.join(root, 'src'), path.join(dist, 'src'));
if (fs.existsSync(path.join(root, 'types'))) {
  copyDir(path.join(root, 'types'), path.join(dist, 'types'));
}

// 2. Copy demo showcase assets into dist/ root
for (const file of ['index.html', 'styles.css', 'favicon.svg']) {
  fs.copyFileSync(path.join(root, 'demo', file), path.join(dist, file));
}

// 3. Copy demo/main.js and rewrite relative library import '../src/index.js' -> './src/index.js'
const mainSrc = fs.readFileSync(path.join(root, 'demo', 'main.js'), 'utf8');
const builtMain = mainSrc.replaceAll("'../src/index.js'", "'./src/index.js'");
fs.writeFileSync(path.join(dist, 'main.js'), builtMain, 'utf8');

// 4. Disable Jekyll processing on GitHub Pages
fs.writeFileSync(path.join(dist, '.nojekyll'), '');

const stats = measureDir(dist);
const srcStats = measureDir(path.join(dist, 'src'));
console.log(
  `KRYX dist/ built: ${stats.files} files, ${(stats.bytes / 1024).toFixed(1)} KB total ` +
  `(core library + all shaders: ${(srcStats.bytes / 1024).toFixed(1)} KB uncompressed, 0 external deps)`
);
