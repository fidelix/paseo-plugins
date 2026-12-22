/*
 * Microphone capture for dictated notes. Paseo has no plugin dictation API, so
 * this records with MediaRecorder and the plugin server transcribes it.
 *
 * The level meter reads an AnalyserNode once per frame and hands back one
 * number; the caller draws it with `transform` only, so the page never reflows
 * while someone talks.
 */

declare const window: any;
declare const navigator: any;
declare const MediaRecorder: any;
declare const FileReader: any;

export interface RecordingOptions {
  /** 0..1, about once per animation frame. */
  onLevel(level: number): void;
  /** Speech was heard, then this long went by in silence. */
  silenceMs: number;
  onSilence(): void;
  /** Nothing above the speech threshold this long after the start. */
  noSpeechMs: number;
  onNoSpeech(): void;
  maxMs: number;
}

export interface Recording {
  /** Stops and returns the audio, or null when nothing was recorded. */
  stop(): Promise<{ data: string; mimeType: string } | null>;
  cancel(): void;
}

export type RecordingError = "unsupported" | "denied" | "failed";

/** RMS of the waveform above which a frame counts as speech (after noise suppression). */
const SPEECH_LEVEL = 0.03;
const PREFERRED_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

export function canRecord(): boolean {
  return Boolean(navigator?.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
}

export async function startRecording(options: RecordingOptions): Promise<Recording | RecordingError> {
  if (!canRecord()) return "unsupported";
  let stream: any;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error: any) {
    return error?.name === "NotAllowedError" || error?.name === "SecurityError" ? "denied" : "failed";
  }
  const mimeType = PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? "";
  let recorder: any;
  try {
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  } catch {
    stopTracks(stream);
    return "failed";
  }
  const chunks: any[] = [];
  recorder.addEventListener("dataavailable", (event: any) => {
    if (event.data?.size) chunks.push(event.data);
  });

  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  const context = AudioContext ? new AudioContext() : null;
  const analyser = context?.createAnalyser() ?? null;
  if (context && analyser) {
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
  }
  const samples = analyser ? new Uint8Array(analyser.fftSize) : null;

  const startedAt = Date.now();
  // Without a level meter there is no telling silence apart: keep whatever was recorded.
  let heardAt = analyser ? 0 : startedAt;
  let quietSince = 0;
  let frame = 0;
  let done = false;
  let smoothed = 0;

  const tick = () => {
    frame = 0;
    if (done) return;
    const now = Date.now();
    if (analyser && samples) {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (let index = 0; index < samples.length; index += 1) {
        const value = (samples[index]! - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / samples.length);
      smoothed = smoothed * 0.6 + rms * 0.4;
      options.onLevel(Math.min(1, smoothed * 6));
      if (rms >= SPEECH_LEVEL) {
        heardAt = now;
        quietSince = 0;
      } else if (heardAt && !quietSince) {
        quietSince = now;
      }
      if (heardAt && quietSince && now - quietSince >= options.silenceMs) return options.onSilence();
      if (!heardAt && now - startedAt >= options.noSpeechMs) return options.onNoSpeech();
    }
    if (now - startedAt >= options.maxMs) return options.onSilence();
    frame = window.requestAnimationFrame(tick);
  };

  const release = () => {
    done = true;
    if (frame) window.cancelAnimationFrame(frame);
    stopTracks(stream);
    void context?.close?.().catch?.(() => {});
  };

  recorder.start(250);
  frame = window.requestAnimationFrame(tick);

  return {
    stop() {
      if (done) return Promise.resolve(null);
      return new Promise((resolve) => {
        recorder.addEventListener(
          "stop",
          () => {
            release();
            const type = recorder.mimeType || mimeType || "audio/webm";
            if (!chunks.length || !heardAt) return resolve(null);
            const blob = new window.Blob(chunks, { type });
            void blobToBase64(blob).then(
              (data) => resolve(data ? { data, mimeType: type } : null),
              () => resolve(null),
            );
          },
          { once: true },
        );
        try {
          recorder.stop();
        } catch {
          release();
          resolve(null);
        }
      });
    },
    cancel() {
      if (done) return;
      release();
      try {
        recorder.stop();
      } catch {
        // Already stopped.
      }
    },
  };
}

export function blobToBase64(blob: any): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function stopTracks(stream: any): void {
  for (const track of stream?.getTracks?.() ?? []) track.stop();
}
