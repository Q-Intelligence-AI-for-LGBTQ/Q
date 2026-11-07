declare module '@ffmpeg/core' {
  interface FFmpegCore {
    FS: {
      readFile(path: string): Uint8Array;
      writeFile(path: string, data: Uint8Array): void;
    };
    ret: number;
    setLogger(logger: (message: unknown) => void): void;
    ffprobe(...args: string[]): number;
    exec(...args: string[]): number;
    reset(): void;
  }

  type CreateCore = (options: { wasmBinary: Uint8Array }) => Promise<FFmpegCore>;
  const createCore: CreateCore | { default: CreateCore };
  export default createCore;
}
