// Local-first data store, synced peer-to-peer with teammates by the Rust side.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { onEvent } from "./native";

export interface Rec<T> {
  id: string;
  value: T;
  ts: number;
  author: string;
}

interface RawRecord<T> {
  collection: string;
  id: string;
  value: T;
  ts: number;
  author: string;
}

export interface TeamInfo {
  id: string;
  name: string;
  personal: boolean;
  online: string[];
}

export interface NetStatus {
  started: boolean;
  online: boolean;
  relay: string | null;
  error: string | null;
  /** Last reason a teammate couldn't be reached, by id. */
  peers: Record<string, string>;
}

export const PERSONAL = "personal";

export const db = {
  list: async <T>(team: string, collection: string): Promise<Rec<T>[]> => {
    const raw = await invoke<RawRecord<T>[]>("db_list", { team, collection });
    return raw.map((r) => ({ id: r.id, value: r.value, ts: r.ts, author: r.author }));
  },
  put: <T>(team: string, collection: string, id: string, value: T) =>
    invoke<RawRecord<T>>("db_put", { team, collection, id, value }),
  del: (team: string, collection: string, id: string) => invoke<void>("db_delete", { team, collection, id }),
};

export const p2p = {
  info: () => invoke<{ me: string; teams: TeamInfo[]; net?: NetStatus }>("p2p_info"),
  setName: (name: string) => invoke<void>("set_display_name", { name }),
  create: (name: string) => invoke<string>("team_create", { name }),
  join: (ticket: string) => invoke<string>("team_join", { ticket }),
  invite: (team: string) => invoke<string>("team_invite", { team }),
  leave: (team: string) => invoke<void>("team_leave", { team }),
};

export const newId = () => crypto.randomUUID();

/** Records of one collection in a team, kept fresh as teammates edit. */
export function useCollection<T>(team: string, collection: string) {
  const [rows, setRows] = useState<Rec<T>[]>([]);
  const reload = useCallback(() => {
    db.list<T>(team, collection)
      .then((r) => setRows(r.sort((a, b) => b.ts - a.ts)))
      .catch(() => {});
  }, [team, collection]);
  useEffect(() => {
    reload();
    let t: number | undefined;
    const off = onEvent<{ team: string; collection: string }>("db-changed", (c) => {
      if (c.team !== team || c.collection !== collection) return;
      window.clearTimeout(t);
      t = window.setTimeout(reload, 150); // coalesce bursts during sync
    });
    return () => {
      off();
      window.clearTimeout(t);
    };
  }, [reload, team, collection]);
  return { rows, reload };
}

/** Compress an image in the webview and store it as a synced blob. Returns its hash. */
export async function putImage(team: string, file: Blob, maxWidth = 1600): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bmp.width);
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.82));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return invoke<string>("blob_put", { team, data: btoa(bin), ext: "jpg" });
}

export const blobPath = (hash: string) => invoke<string>("blob_path", { hash });
