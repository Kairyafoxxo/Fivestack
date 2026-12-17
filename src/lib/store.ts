import { create } from "zustand";
import type { Session } from "@supabase/supabase-js";
import { sb } from "./supabase";
import { loadAgents, loadMaps, type Agent, type ValMap } from "./valorant";

export interface Team {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
}

export interface Profile {
  id: string;
  username: string;
  riot_id: string | null;
}

interface AppStore {
  session: Session | null;
  teams: Team[];
  profiles: Record<string, Profile>;
  /** null = personal space, otherwise a team id. */
  space: string | null;
  maps: ValMap[];
  agents: Agent[];
  toast: string | null;
  setSpace: (id: string | null) => void;
  setSession: (s: Session | null) => void;
  refreshTeams: () => Promise<void>;
  loadGameData: () => Promise<void>;
  showToast: (msg: string) => void;
}

export const useApp = create<AppStore>((set, get) => ({
  session: null,
  teams: [],
  profiles: {},
  space: localStorage.getItem("fs.space") || null,
  maps: [],
  agents: [],
  toast: null,
  setSpace: (id) => {
    if (id) localStorage.setItem("fs.space", id);
    else localStorage.removeItem("fs.space");
    set({ space: id });
  },
  setSession: (s) => {
    set({ session: s });
    if (s) get().refreshTeams();
    else set({ teams: [], profiles: {} });
  },
  refreshTeams: async () => {
    const c = sb();
    if (!c || !get().session) return;
    const { data: teams } = await c.from("teams").select("*").order("created_at");
    const list = (teams ?? []) as Team[];
    const ids = list.map((t) => t.id);
    const profiles: Record<string, Profile> = {};
    if (ids.length) {
      const { data: members } = await c.from("team_members").select("user_id").in("team_id", ids);
      const userIds = [...new Set((members ?? []).map((m) => m.user_id as string))];
      if (userIds.length) {
        const { data: profs } = await c.from("profiles").select("*").in("id", userIds);
        for (const p of (profs ?? []) as Profile[]) profiles[p.id] = p;
      }
    }
    const me = get().session?.user.id;
    if (me && !profiles[me]) {
      const { data } = await c.from("profiles").select("*").eq("id", me).maybeSingle();
      if (data) profiles[me] = data as Profile;
    }
    const space = get().space;
    set({ teams: list, profiles, space: space && !ids.includes(space) ? null : space });
  },
  loadGameData: async () => {
    if (get().maps.length) return;
    try {
      const [maps, agents] = await Promise.all([loadMaps(), loadAgents()]);
      set({ maps, agents });
    } catch {
      get().showToast("Couldn't load map and agent data. Check your connection.");
    }
  },
  showToast: (msg) => {
    set({ toast: msg });
    setTimeout(() => {
      if (get().toast === msg) set({ toast: null });
    }, 4000);
  },
}));

/** Restrict a query to the current space (personal or a team). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function inSpace<Q extends { eq: any; is: any }>(q: Q, space: string | null, userId: string): Q {
  return space ? q.eq("team_id", space) : q.is("team_id", null).eq("owner_id", userId);
}

/** Storage folder for the current space. */
export function storagePrefix(space: string | null, userId: string) {
  return space ?? `me-${userId}`;
}

export function displayName(profiles: Record<string, Profile>, id: string | null | undefined) {
  if (!id) return "someone";
  return profiles[id]?.username ?? "teammate";
}
