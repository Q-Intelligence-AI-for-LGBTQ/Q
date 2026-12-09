import { KokoroTTS, env } from 'kokoro-js';

const VOICES = new Set(['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily', 'bm_george', 'bm_lewis', 'af_heart', 'af_sarah', 'am_michael']);

self.onmessage = async ({ data }: MessageEvent<{ text: string; voiceId: string; speed: number }>) => {
  try {
    env.wasmPaths = new URL('/vendor/nova/', self.location.origin).href;
    const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: 'q8', device: 'wasm',
      progress_callback: event => {
        if (event.status === 'progress' && event.file.endsWith('.onnx')) self.postMessage({ progress: Math.floor(event.progress) });
      },
    });
    const voiceId = VOICES.has(data.voiceId) ? data.voiceId : 'bf_emma';
    const audio = await tts.generate(data.text, { voice: voiceId as 'bf_emma', speed: data.speed });
    const wav = audio.toWav();
    self.postMessage({ wav }, { transfer: [wav] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Nova’s local voice could not be prepared.' });
  }
};
