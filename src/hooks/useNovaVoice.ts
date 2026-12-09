import { useCallback, useEffect, useRef, useState } from 'react';
import { toNovaSpeechText } from '../services/novaSpeechText';

export type NovaVoiceState = 'idle' | 'listening' | 'speaking' | 'error';
export interface NovaVoiceSettings { pitch: number; rate: number; voiceURI: string; }
export interface CloudVoiceAdapter {
  speak(text: string, settings: NovaVoiceSettings): Promise<void>;
  cancel(): void;
}

type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } };
type SpeechRecognitionEventLike = { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> };
interface SpeechRecognitionLike {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechWindow = Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };

const PREFERENCE_KEY = 'q_nova_voice_settings';
function readSettings(): NovaVoiceSettings {
  try {
    const value = JSON.parse(localStorage.getItem(PREFERENCE_KEY) || '{}');
    return { pitch: Math.min(1.5, Math.max(0.5, Number(value.pitch) || 1)), rate: Math.min(1.25, Math.max(0.75, Number(value.rate) || 0.94)), voiceURI: typeof value.voiceURI === 'string' ? value.voiceURI : '' };
  } catch { return { pitch: 1, rate: 0.94, voiceURI: '' }; }
}

function defaultNovaVoice(voices: SpeechSynthesisVoice[]) {
  const language = navigator.language?.toLowerCase();
  const localized = voices.filter(voice => language && voice.lang.toLowerCase() === language);
  const languageVoices = localized.length ? localized : voices;
  const localVoices = languageVoices.filter(voice => voice.localService);
  const available = localVoices.length ? localVoices : languageVoices;
  return available.find(voice => /\bnova\b/i.test(voice.name))
    ?? available.find(voice => /\b(emma|sonia|aria|jenny|samantha|ava)\b/i.test(voice.name))
    ?? available.find(voice => voice.default)
    ?? available[0];
}

export function useNovaVoice({ onTranscript, cloudAdapter }: { onTranscript?: (text: string) => void; cloudAdapter?: CloudVoiceAdapter } = {}) {
  const [state, setState] = useState<NovaVoiceState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [settings, setSettings] = useState<NovaVoiceSettings>(readSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [cloudVoiceActive, setCloudVoiceActive] = useState(false);
  const [cloudVoiceEnabled, setCloudVoiceEnabledState] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const transcriptCallback = useRef(onTranscript);
  transcriptCallback.current = onTranscript;
  const cloudAdapterRef = useRef(cloudAdapter);
  cloudAdapterRef.current = cloudAdapter;
  const operation = useRef(0);

  const cancel = useCallback(() => {
    operation.current += 1;
    try { recognition.current?.abort(); } catch { /* Recognition may already have stopped. */ }
    recognition.current = null;
    window.speechSynthesis?.cancel();
    cloudAdapterRef.current?.cancel();
    setInterimTranscript('');
    setCloudVoiceActive(false);
    setErrorMessage('');
    setState('idle');
  }, []);

  useEffect(() => {
    const updateVoices = () => setVoices(window.speechSynthesis?.getVoices() ?? []);
    updateVoices();
    window.speechSynthesis?.addEventListener?.('voiceschanged', updateVoices);
    const disguise = (event: Event) => {
      if ((event as CustomEvent<{ active?: boolean }>).detail?.active) cancel();
    };
    window.addEventListener('q:camouflage', disguise);
    return () => {
      window.speechSynthesis?.removeEventListener?.('voiceschanged', updateVoices);
      window.removeEventListener('q:camouflage', disguise);
      cancel();
    };
  }, [cancel]);

  const updateSettings = useCallback((next: Partial<NovaVoiceSettings>) => {
    setSettings(current => {
      const updated = { ...current, ...next };
      try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify(updated)); } catch { /* Keep settings for this visit. */ }
      return updated;
    });
  }, []);

  const setCloudVoiceEnabled = useCallback((enabled: boolean) => {
    if (!enabled && cloudAdapterRef.current) {
      cancel();
    }
    setCloudVoiceEnabledState(enabled);
  }, [cancel]);

  const selectedVoice = voices.find(voice => voice.voiceURI === settings.voiceURI) ?? defaultNovaVoice(voices);

  const speak = useCallback(async (text: string) => {
    cancel();
    const currentOperation = operation.current;
    const spokenText = toNovaSpeechText(text) || text;
    if (cloudAdapterRef.current && cloudVoiceEnabled) {
      try {
        setCloudVoiceActive(true); setState('speaking');
        await cloudAdapterRef.current.speak(spokenText, settings);
      } catch {
        if (operation.current === currentOperation) { setErrorMessage('Cloud voice could not speak this reply. Switch to local voice and try again.'); setState('error'); }
      }
      finally {
        if (operation.current === currentOperation) {
          setCloudVoiceActive(false);
          setState(current => current === 'error' ? current : 'idle');
        }
      }
      return;
    }
    if (!window.speechSynthesis || !('SpeechSynthesisUtterance' in window)) { setErrorMessage('This browser does not support voice playback. You can read the transcript below.'); setState('error'); return; }
    const selectedVoice = voices.find(voice => voice.voiceURI === settings.voiceURI) ?? defaultNovaVoice(voices);
    let usedFallbackVoice = false;
    const queueUtterance = (voice?: SpeechSynthesisVoice) => {
      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.pitch = settings.pitch; utterance.rate = settings.rate;
      if (voice) utterance.voice = voice;
      utterance.onstart = () => { if (operation.current === currentOperation) { setErrorMessage(''); setCloudVoiceActive(!!voice && !voice.localService); setState('speaking'); } };
      utterance.onend = () => { if (operation.current === currentOperation) { setCloudVoiceActive(false); setState('idle'); } };
      utterance.onerror = event => {
        if (operation.current !== currentOperation) return;
        const error = (event as SpeechSynthesisErrorEvent).error;
        if (error === 'canceled' || error === 'interrupted') { setCloudVoiceActive(false); setState('idle'); return; }
        if (voice && !usedFallbackVoice) {
          usedFallbackVoice = true;
          queueUtterance();
          return;
        }
        setErrorMessage(error === 'not-allowed'
          ? 'Your browser blocked voice playback. Use Play reply after interacting with the page.'
          : 'Your browser could not play its available voice. Try another voice in Voice settings.');
        setCloudVoiceActive(false);
        setState('error');
      };
      setState('speaking');
      window.speechSynthesis.speak(utterance);
    };
    queueUtterance(selectedVoice);
  }, [cancel, cloudVoiceEnabled, settings, voices]);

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
    instance.onerror = () => {
      if (operation.current === currentOperation) { setErrorMessage('Your browser could not start speech input. Check microphone permission and try again.'); setState('error'); }
    };
    instance.onend = () => {
      if (operation.current !== currentOperation) return;
      recognition.current = null; setInterimTranscript(''); setState(current => current === 'error' ? current : 'idle');
    };
    try { instance.start(); setState('listening'); return true; }
    catch { recognition.current = null; setState('error'); return false; }
  }, [cancel]);

  return { state, errorMessage, settings, voices, voiceLabel: selectedVoice?.name ?? 'Browser default', interimTranscript, cloudVoiceActive, cloudVoiceEnabled, setCloudVoiceEnabled, updateSettings, speak, cancel, startListening, stopListening: cancel, supportsRecognition: !!((window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition) };
}
