import { create } from "zustand";
import { db, p2p, PERSONAL, type NetStatus, type TeamInfo } from "./db";
import { loadAgents, loadMaps, type Agent, type ValMap } from "./valorant";
import { isTauri } from "./native";

interface AppStore {
  me: string;
  teams: TeamInfo[];
  net: NetStatus | null;
  /** Display names by endpoint id, for the current space. */
  names: Record<string, string>;
  /** Team id, or "personal". */
  space: string;
  maps: ValMap[];
  agents: Agent[];
  toast: string | null;
  setSpace: (id: string) => void;
  refreshTeams: () => Promise<void>;
  refreshNames: () => Promise<void>;
  loadGameData: () => Promise<void>;
  showToast: (msg: string) => void;
}

export const useApp = create<AppStore>((set, get) => ({
  me: "",
  teams: [],
  net: null,
  names: {},
  space: localStorage.getItem("fs.space") || PERSONAL,
  maps: [],
  agents: [],
  toast: null,
  setSpace: (id) => {
    localStorage.setItem("fs.space", id);
    set({ space: id });
    get().refreshNames();
  },
  refreshTeams: async () => {
    if (!isTauri()) return;
    const { me, teams, net } = await p2p.info();
    const space = teams.some((t) => t.id === get().space) ? get().space : PERSONAL;
    set({ me, teams, space, net: net ?? null });
    get().refreshNames();
  },
  refreshNames: async () => {
    if (!isTauri()) return;
    const members = await db.list<{ name: string }>(get().space, "member");
    const names: Record<string, string> = {};
    for (const m of members) names[m.id] = m.value.name;
    set({ names });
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

export function displayName(names: Record<string, string>, id: string | null | undefined, me?: string) {
  if (!id) return "someone";
  if (me && id === me) return "you";
  return names[id] ?? "teammate";
}

export function spaceName(teams: TeamInfo[], space: string) {
  return teams.find((t) => t.id === space)?.name ?? "Just me";
}
