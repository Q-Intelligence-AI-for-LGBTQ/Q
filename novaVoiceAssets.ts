import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';

export function novaVoiceAssets(): Plugin {
  const root = '/vendor/nova/';
  const require = createRequire(import.meta.url);
  const fromKokoro = createRequire(require.resolve('kokoro-js'));
  const fromTransformers = createRequire(fromKokoro.resolve('@huggingface/transformers'));
  const onnxDist = dirname(fromTransformers.resolve('onnxruntime-web'));
  const files = new Map<string, string>();
  files.set('lip-sync-worker.js', resolve('node_modules/lip-sync-engine/dist/worker.js'));
  for (const extension of ['js', 'wasm', 'data']) {
    const name = `lip-sync-engine.${extension}`;
    files.set(name, resolve('node_modules/lip-sync-engine/dist/wasm', name));
  }
  for (const extension of ['mjs', 'wasm']) {
    const name = `ort-wasm-simd-threaded.jsep.${extension}`;
    files.set(name, resolve(onnxDist, name));
  }

  return {
    name: 'q-nova-voice-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0];
        if (!url?.startsWith(root)) return next();
        const name = url.slice(root.length);
        const file = files.get(name);
        if (!file) return next();
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('.data') ? 'application/octet-stream' : 'text/javascript');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of files) {
        this.emitFile({ type: 'asset', fileName: `vendor/nova/${name}`, source: readFileSync(file) });
      }
    },
  };
}
