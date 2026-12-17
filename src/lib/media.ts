import { open } from "@tauri-apps/plugin-dialog";
import { getConfig, sb } from "./supabase";
import { native, onEvent } from "./native";
import { storagePrefix } from "./store";

export interface MediaRef {
  kind: "image" | "video" | "youtube" | "link";
  /** Storage path inside the "media" bucket, or a URL for youtube/link. */
  src: string;
  caption?: string;
}

const signed = new Map<string, { url: string; at: number }>();

/** Short-lived URL for a private file in the media bucket. */
export async function signedUrl(path: string): Promise<string | null> {
  const hit = signed.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  const { data } = await sb()!.storage.from("media").createSignedUrl(path, 3600);
  if (!data) return null;
  signed.set(path, { url: data.signedUrl, at: Date.now() });
  return data.signedUrl;
}

/** Uploads a local file through the Rust side (streams, so big clips are fine). */
export async function uploadLocalFile(
  filePath: string,
  space: string | null,
  folder: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const c = sb();
  const cfg = getConfig();
  const { data } = await c!.auth.getSession();
  const session = data.session;
  if (!c || !cfg || !session) throw new Error("Sign in first");
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "bin";
  const objectPath = `${storagePrefix(space, session.user.id)}/${folder}/${crypto.randomUUID()}.${ext}`;
  const uploadId = crypto.randomUUID();
  const off = onEvent<{ uploadId: string; sent: number; total: number }>("upload-progress", (p) => {
    if (p.uploadId === uploadId) onProgress?.(Math.round((p.sent / p.total) * 100));
  });
  try {
    await native.uploadFile({
      filePath,
      supabaseUrl: cfg.url,
      anonKey: cfg.anonKey,
      accessToken: session.access_token,
      bucket: "media",
      objectPath,
      uploadId,
    });
  } finally {
    off();
  }
  return objectPath;
}

export async function pickFiles(kind: "image" | "video", multiple = true): Promise<string[]> {
  const res = await open({
    multiple,
    filters:
      kind === "image"
        ? [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }]
        : [{ name: "Videos", extensions: ["mp4", "mov", "mkv"] }],
  });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

export function youtubeId(url: string): string | null {
  const m = url.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}
