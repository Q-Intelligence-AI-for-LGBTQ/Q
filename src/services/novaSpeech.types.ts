export interface NovaSpeech {
  wav: ArrayBuffer;
  cues: { start: number; end: number; value: string }[];
}

export type NovaSpeechMessage = NovaSpeech | { progress: number } | null;
