// Bundles the server (and the shared workspace) into dist/. npm dependencies
// stay external and are loaded from node_modules at runtime.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies ?? {});

await build({
  entryPoints: {
    index: 'src/index.ts',
    'bot-worker': 'src/bots/worker.ts',
    'gorownet-worker': 'src/bots/gorownetWorker.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external,
  banner: {
    // Allow bundled CommonJS code to call require().
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});

// Copy bundled ONNX models next to dist/gorownet-worker.js
const modelSrc = new URL('./models/gorownet_main.onnx', import.meta.url);
if (existsSync(modelSrc)) {
  const modelDir = new URL('./dist/models/', import.meta.url);
  mkdirSync(modelDir, { recursive: true });
  copyFileSync(modelSrc, new URL('./gorownet_main.onnx', modelDir));
}
