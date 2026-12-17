import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "./native";

export interface PendingUpdate {
  version: string;
  notes?: string;
  install: () => Promise<void>;
}

/** Checks GitHub Releases for a newer signed build. */
export async function checkForUpdate(): Promise<PendingUpdate | null> {
  if (!isTauri() || import.meta.env.DEV) return null;
  const u = await check();
  if (!u) return null;
  return {
    version: u.version,
    notes: u.body,
    install: async () => {
      await u.downloadAndInstall();
      await relaunch();
    },
  };
}
