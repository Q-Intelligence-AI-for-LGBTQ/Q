export interface NovaSpeech { wav: ArrayBuffer; }
export type NovaSpeechMessage = NovaSpeech | { progress: number } | { error: string } | null;
