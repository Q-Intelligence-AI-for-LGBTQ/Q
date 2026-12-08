import { useEffect, useRef, useState } from 'react';
import type { NovaSpeech, NovaSpeechMessage } from '../services/novaSpeech.types';
import { toNovaSpeechText } from '../services/novaSpeechText';

interface NovaVoiceProps {
  reply?: string;
  busy: boolean;
  onVoiceError: () => void;
}

export function NovaVoice({ reply, busy, onVoiceError }: NovaVoiceProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const portrait = useRef<HTMLImageElement>(null);
  const onError = useRef(onVoiceError);
  onError.current = onVoiceError;
  const [state, setState] = useState<'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error'>('loading');
  const [syncUnavailable, setSyncUnavailable] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);

  useEffect(() => {
    const player = audio.current;
    const image = portrait.current;
    if (!reply || !player || !image) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let url: string | undefined;
    let frame = 0;
    let cues: NovaSpeech['cues'] = [];
    let shape = 'X';
    const poses = (motion.matches ? ['X'] : ['A', 'B', 'C', 'D', 'E', 'F', 'X']).map(value => {
      const pose = new Image();
      pose.src = `/nova/${value}.webp`;
      return pose;
    });
    let worker: Worker;
    const showShape = (value: string) => {
      const next = value === 'G' ? 'B' : value === 'H' ? 'C' : value;
      if (next === shape) return;
      shape = next;
      image.src = `/nova/${shape}.webp`;
    };
    const stopAnimation = () => {
      cancelAnimationFrame(frame);
      showShape('X');
    };
    const animate = () => {
      const time = player.currentTime;
      showShape(motion.matches ? 'X' : cues.find(cue => time >= cue.start && time < cue.end)?.value ?? 'X');
      frame = requestAnimationFrame(animate);
    };
    const playing = () => {
      setState('playing');
      cancelAnimationFrame(frame);
      animate();
    };
    const paused = () => {
      stopAnimation();
      setState(player.ended ? 'ended' : 'paused');
    };
    const failed = () => {
      stopAnimation();
      setState('error');
      onError.current();
    };
    player.addEventListener('playing', playing);
    player.addEventListener('pause', paused);
    player.addEventListener('ended', paused);
    player.addEventListener('error', failed);
    const onTimeout = () => {
      worker?.terminate();
      failed();
    };
    let timeout = setTimeout(onTimeout, 120_000);
    try {
      worker = new Worker(new URL('../services/novaSpeech.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<NovaSpeechMessage>) => {
        clearTimeout(timeout);
        if (!data) {
          worker.terminate();
          failed();
          return;
        }
        if ('progress' in data) {
          setDownloadProgress(Number.isFinite(data.progress) ? Math.floor(data.progress / 10) * 10 : null);
          timeout = setTimeout(onTimeout, 120_000);
          return;
        }
        worker.terminate();
        cues = data.cues;
        setSyncUnavailable(!cues.length && !motion.matches);
        url = URL.createObjectURL(new Blob([data.wav], { type: 'audio/wav' }));
        player.src = url;
        setState('ready');
        void player.play().catch(error => {
          if (error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name)) return;
          failed();
        });
      };
      worker.onerror = () => { clearTimeout(timeout); failed(); };
      worker.postMessage({ text: toNovaSpeechText(reply), reducedMotion: motion.matches });
    } catch {
      clearTimeout(timeout);
      failed();
    }
    return () => {
      clearTimeout(timeout);
      worker?.terminate();
      stopAnimation();
      player.removeEventListener('playing', playing);
      player.removeEventListener('pause', paused);
      player.removeEventListener('ended', paused);
      player.removeEventListener('error', failed);
      player.pause();
      player.removeAttribute('src');
      player.load();
      if (url) URL.revokeObjectURL(url);
      poses.length = 0;
    };
  }, [reply]);

  const ready = reply && ['ready', 'playing', 'paused', 'ended'].includes(state);

  function play(replay = false) {
    const player = audio.current;
    if (!player) return;
    if (replay || player.ended) player.currentTime = 0;
    void player.play().catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setState('error');
      onError.current();
    });
  }

  return (
    <section aria-label="Nova Voice" className="overflow-hidden rounded-3xl border border-violet-200 bg-slate-950 text-center text-white shadow-sm">
      <img ref={portrait} src="/nova/X.webp" alt="Nova, the Q Intelligence mascot" className="mx-auto h-[min(40dvh,22rem)] w-full object-contain" />
      <audio ref={audio} hidden />
      <div className="space-y-2 p-4">
        <h2 className="text-lg font-semibold">Nova</h2>
        <p role="status" className="text-sm text-violet-100">
          {busy && !reply ? 'Nova is preparing your reply…' :
            !reply ? 'Send a message to hear Nova reply.' :
            state === 'loading' ? (downloadProgress !== null && downloadProgress < 100 ? `Downloading Nova’s voice model (${downloadProgress}%)…` : 'Preparing audio on this device…') :
            state === 'error' ? 'Voice playback is unavailable. You can read the reply below.' :
            syncUnavailable ? 'Lip sync is unavailable for this reply.' : 'AI-generated voice'}
        </p>
        {ready && (
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-violet-950" onClick={() => state === 'playing' ? audio.current?.pause() : play()}>
              {state === 'playing' ? 'Pause reply' : state === 'paused' ? 'Resume reply' : state === 'ended' ? 'Play again' : 'Play reply'}
            </button>
            {(state === 'playing' || state === 'paused') && <button type="button" className="rounded-lg border border-violet-200 px-4 py-2 text-sm font-semibold" onClick={() => play(true)}>Replay from start</button>}
          </div>
        )}
      </div>
    </section>
  );
}
