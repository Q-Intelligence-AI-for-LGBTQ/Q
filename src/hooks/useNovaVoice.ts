import { useCallback, useEffect, useRef, useState } from 'react';
import { toNovaSpeechText } from '../services/novaSpeechText';
import type { NovaSpeechMessage } from '../services/novaSpeech.types';

export type NovaVoiceState = 'idle' | 'listening' | 'preparing' | 'speaking' | 'error';
export interface NovaVoiceSettings { rate: number; voiceURI: string; }
export interface NovaVoiceOption { voiceURI: string; name: string; lang: string; localService: true; }
export interface CloudVoiceAdapter {
  speak(text: string, settings: NovaVoiceSettings): Promise<void>;
  cancel(): void;
}

type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } };
type SpeechRecognitionEventLike = { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> };
type SpeechRecognitionErrorLike = { error: string };
interface SpeechRecognitionLike {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechWindow = Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };

function speechRecognitionErrorMessage(error: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone or speech recognition access was blocked. Allow access for this site in your browser settings, then try again.';
    case 'audio-capture':
    case 'NotFoundError':
    case 'NotReadableError':
      return 'No usable microphone was found. Connect or enable a microphone, then try again.';
    case 'network':
      return 'The browser could not reach its speech recognition service. Check your internet connection and try again.';
    case 'no-speech':
      return 'No speech was detected. Check microphone access and try again.';
    default:
      return 'The browser could not start speech input. Check microphone and site permissions, then try again.';
  }
}

const VOICE_OPTIONS: NovaVoiceOption[] = [
  { voiceURI: 'bf_emma', name: 'Nova · Video-inspired match', lang: 'English (UK)', localService: true },
  { voiceURI: 'bf_isabella', name: 'English (UK) · Soft', lang: 'English (UK)', localService: true },
  { voiceURI: 'bf_alice', name: 'English (UK) · Clear', lang: 'English (UK)', localService: true },
  { voiceURI: 'bf_lily', name: 'English (UK) · Light', lang: 'English (UK)', localService: true },
  { voiceURI: 'bm_george', name: 'English (UK) · Low', lang: 'English (UK)', localService: true },
  { voiceURI: 'bm_lewis', name: 'English (UK) · Warm', lang: 'English (UK)', localService: true },
  { voiceURI: 'af_heart', name: 'English (US) · Warm', lang: 'English (US)', localService: true },
  { voiceURI: 'af_sarah', name: 'English (US) · Clear', lang: 'English (US)', localService: true },
  { voiceURI: 'am_michael', name: 'English (US) · Low', lang: 'English (US)', localService: true },
];
const DEFAULT_SETTINGS: NovaVoiceSettings = { rate: 0.94, voiceURI: 'bf_emma' };
const PREFERENCE_KEY = 'q_nova_voice_settings_v2';
const announceAudioLevel = (level: number) => window.dispatchEvent(new CustomEvent('q:nova-audio-level', { detail: { level } }));

function readSettings(): NovaVoiceSettings {
  try {
    const value = JSON.parse(localStorage.getItem(PREFERENCE_KEY) || '{}');
    const voiceURI = VOICE_OPTIONS.some(option => option.voiceURI === value.voiceURI) ? value.voiceURI : DEFAULT_SETTINGS.voiceURI;
    return { rate: Math.min(1.25, Math.max(0.75, Number(value.rate) || DEFAULT_SETTINGS.rate)), voiceURI };
  } catch { return DEFAULT_SETTINGS; }
}

export function useNovaVoice({ onTranscript, cloudAdapter }: { onTranscript?: (text: string) => void; cloudAdapter?: CloudVoiceAdapter } = {}) {
  const [state, setState] = useState<NovaVoiceState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [settings, setSettings] = useState<NovaVoiceSettings>(readSettings);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [cloudVoiceActive, setCloudVoiceActive] = useState(false);
  const [cloudVoiceEnabled, setCloudVoiceEnabledState] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const transcriptCallback = useRef(onTranscript);
  transcriptCallback.current = onTranscript;
  const cloudAdapterRef = useRef(cloudAdapter);
  cloudAdapterRef.current = cloudAdapter;
  const operation = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const playbackCleanup = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    operation.current += 1;
    try { recognition.current?.abort(); } catch { /* Recognition may already have stopped. */ }
    recognition.current = null;
    workerRef.current?.terminate(); workerRef.current = null;
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    playbackCleanup.current?.(); playbackCleanup.current = null;
    window.speechSynthesis?.cancel();
    cloudAdapterRef.current?.cancel();
    setInterimTranscript(''); setProgress(null); setCloudVoiceActive(false); setErrorMessage(''); setState('idle');
    announceAudioLevel(0);
  }, []);

  useEffect(() => {
    const disguise = (event: Event) => { if ((event as CustomEvent<{ active?: boolean }>).detail?.active) cancel(); };
    window.addEventListener('q:camouflage', disguise);
    return () => { window.removeEventListener('q:camouflage', disguise); cancel(); };
  }, [cancel]);

  const updateSettings = useCallback((next: Partial<NovaVoiceSettings>) => {
    setSettings(current => {
      const updated = { ...current, ...next };
      try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify(updated)); } catch { /* Keep settings for this visit. */ }
      return updated;
    });
  }, []);

  const setCloudVoiceEnabled = useCallback((enabled: boolean) => {
    if (!enabled && cloudAdapterRef.current) cancel();
    setCloudVoiceEnabledState(enabled);
  }, [cancel]);

  const playLocalWav = useCallback((wav: ArrayBuffer, currentOperation: number) => {
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    const player = new Audio(url);
    // Synthesis speed is already applied by Kokoro in the worker.
    player.preservesPitch = true;
    let frame = 0;
    let context: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    let samples: Uint8Array<ArrayBuffer> | undefined;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      cancelAnimationFrame(frame);
      player.pause(); player.removeAttribute('src'); player.load(); URL.revokeObjectURL(url);
      if (context) void context.close().catch(() => undefined);
      if (playbackCleanup.current === cleanup) playbackCleanup.current = null;
      announceAudioLevel(0);
    };
    playbackCleanup.current = cleanup;
    try {
      if (window.AudioContext) {
        context = new AudioContext(); analyser = context.createAnalyser(); analyser.fftSize = 256;
        const source = context.createMediaElementSource(player);
        source.connect(analyser); analyser.connect(context.destination); samples = new Uint8Array(analyser.fftSize);
        const sampleAmplitude = () => {
          if (!analyser || !samples || cleaned || operation.current !== currentOperation) return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) { const normalized = (sample - 128) / 128; sum += normalized * normalized; }
          announceAudioLevel(Math.min(1, Math.sqrt(sum / samples.length) * 3.5));
          frame = requestAnimationFrame(sampleAmplitude);
        };
        void context.resume().catch(() => undefined);
        frame = requestAnimationFrame(sampleAmplitude);
      }
    } catch { /* Speech remains usable without audio-reactive visuals. */ }
    player.onplaying = () => { if (operation.current === currentOperation) { setErrorMessage(''); setState('speaking'); } };
    player.onended = () => { if (operation.current === currentOperation) setState('idle'); cleanup(); };
    player.onerror = () => {
      if (operation.current === currentOperation) { setErrorMessage('Nova’s local voice could not play. Tap Play reply to try again.'); setState('error'); }
      cleanup();
    };
    void player.play().catch(() => {
      if (operation.current === currentOperation) { setErrorMessage('Your browser blocked Nova’s voice. Tap Play reply to start it.'); setState('error'); }
      cleanup();
    });
  }, []);

  const speak = useCallback(async (text: string) => {
    cancel();
    const currentOperation = operation.current;
    const spokenText = toNovaSpeechText(text) || text;
    if (cloudAdapterRef.current && cloudVoiceEnabled) {
      try {
        setCloudVoiceActive(true); setState('speaking');
        await cloudAdapterRef.current.speak(spokenText, settings);
      } catch {
        if (operation.current === currentOperation) { setErrorMessage('Cloud voice could not speak this reply. Switch to Nova’s local voice and try again.'); setState('error'); }
      } finally {
        if (operation.current === currentOperation) { setCloudVoiceActive(false); setState(current => current === 'error' ? current : 'idle'); }
      }
      return;
    }

    setState('preparing'); setProgress(null); setErrorMessage('');
    try {
      const worker = new Worker(new URL('../services/novaSpeech.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      timeoutRef.current = window.setTimeout(() => {
        if (operation.current !== currentOperation) return;
        worker.terminate(); workerRef.current = null; timeoutRef.current = null;
        setErrorMessage('Nova’s local voice model took too long to respond. Keep this page open for the first model download, then retry.'); setState('error');
      }, 180_000);
      worker.onmessage = ({ data }: MessageEvent<NovaSpeechMessage>) => {
        if (operation.current !== currentOperation) return;
        if (data && 'progress' in data) { setProgress(Math.max(0, Math.min(100, Math.floor(data.progress)))); return; }
        if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null; worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        if (!data || 'error' in data) {
          setErrorMessage(data && 'error' in data ? `Nova’s local voice could not load: ${data.error}` : 'Nova’s local voice could not load. Check WebAssembly support and try again.');
          setState('error'); return;
        }
        if (!('wav' in data)) return;
        setProgress(null);
        playLocalWav(data.wav, currentOperation);
      };
      worker.onerror = () => {
        if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
        if (operation.current !== currentOperation) return;
        worker.terminate(); if (workerRef.current === worker) workerRef.current = null;
        setErrorMessage('Nova’s local voice could not start. Check WebAssembly support and try again.'); setState('error');
      };
      worker.postMessage({ text: spokenText, voiceId: settings.voiceURI, speed: settings.rate });
    } catch {
      setErrorMessage('Nova’s local voice could not start. Try refreshing the page.'); setState('error');
    }
  }, [cancel, cloudVoiceEnabled, playLocalWav, settings]);

  const startListening = useCallback(() => {
    cancel();
    const SpeechRecognition = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
    if (!SpeechRecognition) { setErrorMessage('Speech input isn’t supported by this browser. You can type below.'); setState('error'); return false; }
    const instance = new SpeechRecognition();
    const currentOperation = operation.current;
    recognition.current = instance;
    instance.lang = navigator.language || 'en-US'; instance.interimResults = true; instance.continuous = false;
    instance.onresult = event => {
      if (operation.current !== currentOperation) return;
      let finalText = '', interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      setInterimTranscript(interim);
      if (finalText.trim()) transcriptCallback.current?.(finalText.trim());
    };
    instance.onerror = event => {
      if (operation.current === currentOperation) { setErrorMessage(speechRecognitionErrorMessage(event.error)); setState('error'); }
    };
    instance.onend = () => {
      if (operation.current !== currentOperation) return;
      recognition.current = null; setInterimTranscript(''); setState(current => current === 'error' ? current : 'idle');
    };
    try { instance.start(); setState('listening'); return true; }
    catch (error: unknown) {
      recognition.current = null;
      setErrorMessage(speechRecognitionErrorMessage(error instanceof Error ? error.name : ''));
      setState('error'); return false;
    }
  }, [cancel]);

  const selectedVoice = VOICE_OPTIONS.find(voice => voice.voiceURI === settings.voiceURI) ?? VOICE_OPTIONS[0];
  const supportsRecognition = !!((window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition);
  return { state, errorMessage, progress, settings, voices: VOICE_OPTIONS, voiceLabel: selectedVoice.name, interimTranscript, cloudVoiceActive, cloudVoiceEnabled, setCloudVoiceEnabled, updateSettings, speak, cancel, startListening, stopListening: cancel, supportsRecognition };
}
