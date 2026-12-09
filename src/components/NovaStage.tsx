import { useEffect, useRef, useState } from 'react';
import { Captions, Mic, MicOff, Phone, Play, ShieldCheck, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { NovaVoiceOption, NovaVoiceSettings, NovaVoiceState } from '../hooks/useNovaVoice';

export type NovaStageState = 'entering' | 'idle' | 'listening' | 'thinking' | 'speaking' | 'exiting';

interface NovaStageProps {
  state: NovaStageState;
  voiceState: NovaVoiceState;
  caption: string;
  interimTranscript?: string;
  silent: boolean;
  voices: NovaVoiceOption[];
  voiceLabel: string;
  voiceSettings: NovaVoiceSettings;
  cloudVoiceActive?: boolean;
  cloudVoiceAvailable?: boolean;
  cloudVoiceEnabled?: boolean;
  cloudAiActive?: boolean;
  transcriptOpen: boolean;
  supportsRecognition: boolean;
  onToggleSilent: () => void;
  onToggleTranscript: () => void;
  onListen: () => void;
  onCancelVoice: () => void;
  onReplay: () => void;
  onPreviewVoice: () => void;
  errorMessage?: string;
  voiceProgress?: number | null;
  onVoiceSettings: (settings: Partial<NovaVoiceSettings>) => void;
  onCloudVoiceChange?: (enabled: boolean) => void;
  onOpenHelpline: () => void;
}

const statusText: Record<NovaStageState, string> = {
  entering: 'A little space to be yourself', idle: 'Here with you', listening: 'Microphone listening',
  thinking: 'Taking a moment to think', speaking: 'Nova is speaking', exiting: 'Clearing this moment'
};

export function NovaStage(props: NovaStageProps) {
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLElement>(null);
  const [entered, setEntered] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mediaPaused, setMediaPaused] = useState(false);

  useEffect(() => {
    const updateLevel = (event: Event) => {
      const level = (event as CustomEvent<{ level?: number }>).detail?.level;
      const normalized = Math.min(1, Math.max(0, level ?? 0));
      stage.current?.style.setProperty('--nova-audio-glow', `${normalized * 56}px`);
      stage.current?.style.setProperty('--nova-audio-opacity', String(0.12 + normalized * 0.5));
    };
    window.addEventListener('q:nova-audio-level', updateLevel);
    return () => window.removeEventListener('q:nova-audio-level', updateLevel);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setEntered(true), 1200);
    const disguise = (event: Event) => {
      const active = !!(event as CustomEvent<{ active?: boolean }>).detail?.active;
      if (active) {
        video.current?.pause();
        setMediaPaused(true);
      } else {
        setMediaPaused(false);
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) void video.current?.play().catch(() => undefined);
      }
    };
    window.addEventListener('q:camouflage', disguise);
    return () => { window.clearTimeout(timer); window.removeEventListener('q:camouflage', disguise); };
  }, []);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (props.state === 'exiting' || mediaPaused || reduceMotion) player.pause();
    else if (player.paused) void player.play().catch(() => undefined);
  }, [props.state, mediaPaused]);

  const stageState: NovaStageState = !entered ? 'entering' : props.state;

  return (
    <section ref={stage} aria-label="Nova voice companion" className="nova-stage relative isolate flex min-h-[min(76dvh,760px)] w-full flex-col items-center justify-between overflow-hidden rounded-[2rem] border border-white/10 px-4 py-5 text-center text-white sm:px-8 sm:py-7" data-state={stageState}>
      <div className="nova-stage-stars pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />
      <div className="relative z-10 flex w-full flex-wrap items-center justify-between gap-2">
        <div className="text-left">
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-violet-200/70">Q Intelligence</p>
          <p className="mt-1 text-sm font-semibold text-white/90">A private space to talk</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={props.onOpenHelpline} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/15 px-3 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/25" aria-label="Open 24/7 helpline resources">
            <Phone size={14} className="text-rose-300" /> 24/7 Helpline
          </button>
          {props.cloudVoiceActive && <span role="status" className="rounded-full border border-fuchsia-300/30 bg-fuchsia-400/10 px-3 py-2 text-[11px] font-semibold text-fuchsia-100">Cloud AI &amp; Voice Active</span>}
          {props.cloudAiActive && !props.cloudVoiceActive && <span role="status" className="rounded-full border border-sky-300/30 bg-sky-400/10 px-3 py-2 text-[11px] font-semibold text-sky-100">Hosted AI active · Voice stays on device</span>}
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 w-full flex-col items-center justify-center py-2">
        <div className={`nova-orbit nova-orbit-one ${stageState === 'speaking' ? 'nova-orbit-speaking' : ''}`} aria-hidden="true" />
        <div className={`nova-orbit nova-orbit-two ${stageState === 'listening' ? 'nova-orbit-listening' : ''}`} aria-hidden="true" />
        <div className={`nova-video-shell ${stageState === 'entering' ? 'nova-entering' : ''} ${stageState === 'thinking' ? 'nova-thinking' : ''} ${stageState === 'speaking' ? 'nova-speaking' : ''} ${stageState === 'listening' ? 'nova-listening' : ''} ${stageState === 'exiting' ? 'nova-exiting' : ''}`}>
          <video ref={video} className="nova-avatar-video" src="/nova/nova-loop.mp4" poster="/nova/X.webp" autoPlay loop muted playsInline preload="metadata" aria-label="Nova, a glowing cosmic companion" />
          <span className="nova-core-glow" aria-hidden="true" />
        </div>
        <div className="relative z-10 mt-1">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Nova</h2>
          <p role="status" aria-live="polite" className="mt-1 text-sm text-violet-100/80">{statusText[stageState]}</p>
        <p className="mt-1 text-[11px] text-violet-100/55">On-device Nova voice · {props.voiceLabel}</p>
        </div>
      </div>

      <div className="relative z-10 w-full max-w-2xl space-y-4">
        <p aria-live="polite" aria-atomic="true" className="mx-auto min-h-12 max-w-xl text-sm leading-6 text-white/90 sm:text-base">
          {props.interimTranscript ? <span className="text-cyan-100">{props.interimTranscript}</span> : props.caption || 'Whenever you’re ready, you can speak or type.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" disabled={!props.supportsRecognition && props.voiceState !== 'listening'} onClick={props.voiceState === 'listening' ? props.onCancelVoice : props.onListen} aria-label={props.voiceState === 'listening' ? 'Stop listening' : 'Speak to Nova'} aria-pressed={props.voiceState === 'listening'} className={`inline-flex min-h-12 items-center gap-2 rounded-full px-5 text-sm font-semibold transition focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50 ${props.voiceState === 'listening' ? 'bg-cyan-300 text-slate-950' : 'bg-white text-slate-950 hover:bg-violet-100'}`}>
            {props.voiceState === 'listening' ? <MicOff size={17} /> : <Mic size={17} />}{props.voiceState === 'listening' ? 'Stop listening' : 'Talk to Nova'}
          </button>
          {props.caption && <button type="button" onClick={props.onReplay} className="inline-flex min-h-12 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-sm font-semibold text-white transition hover:bg-white/10"><Play size={16} />Play reply</button>}
          <button type="button" onClick={props.onToggleSilent} aria-pressed={props.silent} className="inline-flex min-h-12 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-sm font-semibold text-white transition hover:bg-white/10">
            {props.silent ? <VolumeX size={17} /> : <Volume2 size={17} />}{props.silent ? 'Text only' : 'Voice on'}
          </button>
          <button type="button" onClick={props.onToggleTranscript} aria-expanded={props.transcriptOpen} aria-controls="nova-transcript" className="inline-flex min-h-12 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-sm font-semibold text-white transition hover:bg-white/10">
            <Captions size={17} />{props.transcriptOpen ? 'Hide transcript' : 'Transcript'}
          </button>
          <button type="button" onClick={() => setSettingsOpen(open => !open)} aria-expanded={settingsOpen} className="inline-flex min-h-12 items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 text-sm font-semibold text-white transition hover:bg-white/10">
            <SlidersHorizontal size={17} />Voice settings
          </button>
          {props.cloudVoiceAvailable && <button type="button" aria-pressed={!!props.cloudVoiceEnabled} onClick={() => props.onCloudVoiceChange?.(!props.cloudVoiceEnabled)} className={`inline-flex min-h-12 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition ${props.cloudVoiceEnabled ? 'border-fuchsia-300/50 bg-fuchsia-400/15 text-fuchsia-100' : 'border-white/20 bg-white/5 text-white hover:bg-white/10'}`}>
            {props.cloudVoiceEnabled ? 'Cloud voice on' : 'Use cloud voice'}
          </button>}
        </div>
        <p className="text-[11px] leading-5 text-white/55">{props.supportsRecognition ? 'Microphone transcription is handled by your browser; on-device processing varies.' : 'Speech input isn’t supported by this browser. You can type below.'}</p>
        {props.cloudVoiceAvailable && props.cloudVoiceEnabled && <p className="text-xs text-fuchsia-100/80">Cloud voice is opted in. Nova’s reply text is sent to the configured voice provider when spoken.</p>}
        {props.voiceState === 'preparing' && <p role="status" aria-live="polite" className="text-xs text-cyan-100">Preparing Nova’s on-device voice{props.voiceProgress == null ? '… first use downloads the voice model' : ` · ${props.voiceProgress}%`}</p>}
        {props.voiceState === 'error' && <p role="status" className="text-xs text-amber-100">{props.errorMessage || 'Voice isn’t available right now. You can keep chatting by text.'}</p>}
        {settingsOpen && <div className="mx-auto grid max-w-xl gap-3 rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-left sm:grid-cols-2">
          <label className="space-y-1 text-xs text-violet-100">Nova’s voice
            <select value={props.voiceSettings.voiceURI} onChange={event => props.onVoiceSettings({ voiceURI: event.target.value })} className="block min-h-10 w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-sm text-white">
              {props.voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang} · on device</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs text-violet-100">Speaking rate <span>{props.voiceSettings.rate.toFixed(2)}×</span>
            <input aria-label="Speaking rate" type="range" min="0.75" max="1.25" step="0.05" value={props.voiceSettings.rate} onChange={event => props.onVoiceSettings({ rate: Number(event.target.value) })} className="block min-h-10 w-full accent-cyan-300" />
          </label>
          <button type="button" onClick={props.onPreviewVoice} className="min-h-10 rounded-lg border border-violet-200/20 bg-violet-400/10 px-3 text-sm font-semibold text-violet-100 hover:bg-violet-400/20 sm:col-span-2">Preview Nova’s voice</button>
          <p className="flex items-start gap-1.5 text-[11px] leading-5 text-white/60 sm:col-span-2"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-300" />Nova’s speech is generated on this device. Microphone transcription uses your browser’s speech recognition service, whose processing location varies by browser.</p>
        </div>}
      </div>
    </section>
  );
}
