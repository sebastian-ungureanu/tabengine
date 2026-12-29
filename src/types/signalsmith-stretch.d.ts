declare module 'signalsmith-stretch' {
  export interface SignalsmithStretchScheduleOptions {
    output?: number;
    active?: boolean;
    input?: number;
    rate?: number;
    semitones?: number;
    tonalityHz?: number;
    formantSemitones?: number;
    formantCompensation?: boolean;
    formantBaseHz?: number;
    loopStart?: number;
    loopEnd?: number;
  }

  export interface SignalsmithStretchConfigureOptions {
    blockMs?: number | null;
    intervalMs?: number;
    splitComputation?: boolean;
    preset?: 'default' | 'cheaper';
  }

  export interface SignalsmithStretchNode extends AudioWorkletNode {
    inputTime: number;
    schedule(options: SignalsmithStretchScheduleOptions): Promise<void>;
    start(
      when?: number,
      offset?: number,
      duration?: number,
      rate?: number,
      semitones?: number
    ): Promise<void>;
    stop(when?: number): Promise<void>;
    addBuffers(buffers: Float32Array[], transfer?: Transferable[]): Promise<number>;
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number } | void>;
    latency(): Promise<number>;
    configure(options: SignalsmithStretchConfigureOptions): Promise<void>;
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): Promise<void>;
  }

  export default function SignalsmithStretch(
    audioContext: BaseAudioContext,
    channelOptions?: AudioWorkletNodeOptions
  ): Promise<SignalsmithStretchNode>;
}
