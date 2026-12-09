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
    return { pitch: Math.min(1.5, Math.max(0.5, Number(value.pitch) || 1)), rate: Math.min(1.25, Math.max(0.75, Number(value.rate) || 1)), voiceURI: typeof value.voiceURI === 'string' ? value.voiceURI : '' };
  } catch { return { pitch: 1, rate: 1, voiceURI: '' }; }
}

export function useNovaVoice({ onTranscript, cloudAdapter }: { onTranscript?: (text: string) => void; cloudAdapter?: CloudVoiceAdapter } = {}) {
  const [state, setState] = useState<NovaVoiceState>('idle');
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

  const cancel = useCallback(() => {
    try { recognition.current?.abort(); } catch { /* Recognition may already have stopped. */ }
    recognition.current = null;
    window.speechSynthesis?.cancel();
    cloudAdapterRef.current?.cancel();
    setInterimTranscript('');
    setCloudVoiceActive(false);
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
      cloudAdapterRef.current.cancel();
      setCloudVoiceActive(false);
      setState(current => current === 'speaking' ? 'idle' : current);
    }
    setCloudVoiceEnabledState(enabled);
  }, []);

  const speak = useCallback(async (text: string) => {
    cancel();
    const spokenText = toNovaSpeechText(text) || text;
    if (cloudAdapterRef.current && cloudVoiceEnabled) {
      try {
        setCloudVoiceActive(true); setState('speaking');
        await cloudAdapterRef.current.speak(spokenText, settings);
      } catch { setState('error'); }
      finally { setCloudVoiceActive(false); setState(current => current === 'error' ? current : 'idle'); }
      return;
    }
    if (!window.speechSynthesis || !('SpeechSynthesisUtterance' in window)) { setState('error'); return; }
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.pitch = settings.pitch; utterance.rate = settings.rate;
    const selectedVoice = voices.find(voice => voice.voiceURI === settings.voiceURI);
    if (selectedVoice) utterance.voice = selectedVoice;
    utterance.onstart = () => setState('speaking');
    utterance.onend = () => setState('idle');
    utterance.onerror = () => setState('error');
    setState('speaking');
    window.speechSynthesis.speak(utterance);
  }, [cancel, cloudVoiceEnabled, settings, voices]);

  const startListening = useCallback(() => {
    cancel();
    const SpeechRecognition = (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition;
    if (!SpeechRecognition) { setState('error'); return false; }
    const instance = new SpeechRecognition();
    recognition.current = instance;
    instance.lang = navigator.language || 'en-US'; instance.interimResults = true; instance.continuous = false;
    instance.onresult = event => {
      let finalText = '', interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      setInterimTranscript(interim);
      if (finalText.trim()) transcriptCallback.current?.(finalText.trim());
    };
    instance.onerror = () => setState('error');
    instance.onend = () => { recognition.current = null; setInterimTranscript(''); setState(current => current === 'error' ? current : 'idle'); };
    try { instance.start(); setState('listening'); return true; }
    catch { recognition.current = null; setState('error'); return false; }
  }, [cancel]);

  return { state, settings, voices, interimTranscript, cloudVoiceActive, cloudVoiceEnabled, setCloudVoiceEnabled, updateSettings, speak, cancel, startListening, stopListening: cancel, supportsRecognition: !!((window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition) };
}
