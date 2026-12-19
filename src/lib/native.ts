// Typed wrappers around the Rust commands.
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type EncoderPref = "auto" | "nvenc" | "amf" | "qsv" | "cpu";

export interface Settings {
  clipsDir: string;
  vodsDir: string;
  replaySeconds: number;
  clipHotkey: string;
  vodHotkey: string;
  fps: number;
  bitrateMbps: number;
  encoder: EncoderPref;
  monitor: number;
  autoReplay: boolean;
  autoVod: boolean;
  recordSystemAudio: boolean;
  recordMic: boolean;
  outputDevice: string | null;
  markHotkey: string;
  vodLimitGb: number;
  micDevice: string | null;
  clipSound: boolean;
  runInBackground: boolean;
  launchOnStartup: boolean;
  ffmpegPath: string | null;
  displayName: string;
  dataDir: string | null;
  detectedEncoder: EncoderPref | null;
}

export interface RecorderStatus {
  buffering: boolean;
  vodRecording: boolean;
  vodStartedAt: string | null;
  encoder: string | null;
  gameRunning: boolean;
  lastError: string | null;
  probeLog: string[];
  wanted: boolean;
}

export interface MediaFile {
  path: string;
  name: string;
  size: number;
  modified: number;
  thumb: string | null;
}

export const isTauri = () => "__TAURI_INTERNALS__" in window;

export const native = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (s: Settings) => invoke<Settings>("save_settings", { new: s }),
  getStatus: () => invoke<RecorderStatus>("get_status"),
  startBuffer: () => invoke<RecorderStatus>("start_buffer"),
  stopBuffer: () => invoke<RecorderStatus>("stop_buffer"),
  saveClip: () => invoke<void>("save_clip"),
  toggleVod: () => invoke<boolean>("toggle_vod"),
  detectEncoder: () => invoke<string>("detect_encoder"),
  listAudioDevices: () => invoke<{ outputs: string[]; inputs: string[] }>("list_audio_devices"),
  listMedia: (kind: "clips" | "vods") => invoke<MediaFile[]>("list_media", { kind }),
  renameMedia: (path: string, name: string) => invoke<string>("rename_media", { path, name }),
  deleteMedia: (path: string) => invoke<void>("delete_media", { path }),
  trimMedia: (path: string, start: number, end: number, exact?: boolean) =>
    invoke<string>("trim_media", { path, start, end, exact }),
  exportSmall: (path: string, targetMb?: number) => invoke<string>("export_small", { path, targetMb }),
  mediaMarkers: (path: string) => invoke<number[]>("media_markers", { path }),
  dataDirInfo: () => invoke<{ path: string; sizeBytes: number }>("data_dir_info"),
  moveDataDir: (dir: string) => invoke<void>("move_data_dir", { dir }),
  showInFolder: (path: string) => invoke<void>("show_in_folder", { path }),
};

export const fileUrl = (path: string) => convertFileSrc(path);

export function onEvent<T>(name: string, cb: (payload: T) => void): () => void {
  let un: UnlistenFn | undefined;
  let dead = false;
  listen<T>(name, (e) => cb(e.payload)).then((u) => {
    if (dead) u();
    else un = u;
  });
  return () => {
    dead = true;
    un?.();
  };
}

export function formatBytes(n: number) {
  if (n > 1e9) return (n / 1e9).toFixed(1) + " GB";
  if (n > 1e6) return (n / 1e6).toFixed(1) + " MB";
  return Math.round(n / 1e3) + " KB";
}

export function formatTime(t: number) {
  if (!isFinite(t)) return "0:00";
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}
