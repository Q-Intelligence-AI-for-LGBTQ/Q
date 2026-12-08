import { KokoroTTS, TextSplitterStream, env } from 'kokoro-js';
import { WorkerPool, float32ToInt16 } from 'lip-sync-engine';
import type { NovaSpeech } from './novaSpeech.types';

function toWav(chunks: Float32Array[], sampleRate: number): ArrayBuffer {
  const samples = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const header = new DataView(buffer);
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  header.setUint32(4, buffer.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, 'data');
  header.setUint32(40, samples * 2, true);
  const pcm = new Int16Array(buffer, 44);
  let offset = 0;
  for (const chunk of chunks) {
    pcm.set(float32ToInt16(chunk), offset);
    offset += chunk.length;
  }
  return buffer;
}

async function speak(text: string, reducedMotion: boolean): Promise<NovaSpeech> {
  if (!text) throw new Error('No speakable text');
  const vendor = new URL('/vendor/nova/', self.location.origin);
  env.wasmPaths = vendor.href;
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: event => {
      if (event.status === 'progress' && event.file.endsWith('.onnx')) {
        self.postMessage({ progress: Math.floor(event.progress) });
      }
    },
  });
  const chunks: Float32Array[] = [];
  const cues: NovaSpeech['cues'] = [];
  let sampleRate = 24_000;
  let offset = 0;
  let engine = reducedMotion ? null : WorkerPool.getInstance(1);
  if (engine) {
    try {
      await engine.init({
        workerScriptUrl: new URL('lip-sync-worker.js', vendor).href,
        wasmPath: new URL('lip-sync-engine.wasm', vendor).href,
        jsPath: new URL('lip-sync-engine.js', vendor).href,
        dataPath: new URL('lip-sync-engine.data', vendor).href,
      });
    } catch {
      engine = null;
    }
  }
  // Kokoro's iterator waits for explicit end-of-input before it can finish.
  const sentences = new TextSplitterStream();
  sentences.push(text);
  sentences.close();
  for await (const { text: spokenText, audio } of tts.stream(sentences, { voice: 'bf_emma' })) {
    sampleRate = audio.sampling_rate;
    chunks.push(audio.audio);
    if (engine) {
      try {
        const result = await engine.analyze(float32ToInt16(audio.audio), { dialogText: spokenText, sampleRate });
        cues.push(...result.mouthCues.map(cue => ({ ...cue, start: cue.start + offset, end: cue.end + offset })));
      } catch {
        engine = null;
        cues.length = 0;
      }
    }
    offset += audio.audio.length / sampleRate;
  }
  if (!chunks.length) throw new Error('Empty speech');
  return { wav: toWav(chunks, sampleRate), cues };
}

self.onmessage = async ({ data }: MessageEvent<{ text: string; reducedMotion: boolean }>) => {
  try {
    const result = await speak(data.text, data.reducedMotion);
    self.postMessage(result, { transfer: [result.wav] });
  } catch {
    self.postMessage(null);
  }
};
