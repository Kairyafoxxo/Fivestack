import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { blobPath } from "./db";
import { fileUrl } from "./native";

/** Attachment on a lineup. Images are synced to teammates; videos are links. */
export interface MediaRef {
  kind: "image" | "youtube" | "link";
  /** Blob hash for images, URL otherwise. */
  src: string;
}

export function useBlobUrl(hash?: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hash) return setUrl(null);
    blobPath(hash)
      .then((p) => setUrl(fileUrl(p)))
      .catch(() => setUrl(null));
  }, [hash]);
  return url;
}

export async function pickVideo(): Promise<string | null> {
  const res = await open({ multiple: false, filters: [{ name: "Videos", extensions: ["mp4", "mov", "mkv"] }] });
  return typeof res === "string" ? res : null;
}

export function youtubeId(url: string): string | null {
  const m = url.match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([\w-]{11})/);
  return m ? m[1] : null;
}
