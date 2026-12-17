// Map and agent data from valorant-api.com (community API serving Riot's public
// game assets). Cached in localStorage for a day so the app works offline.

export interface Callout {
  name: string;
  region: string;
  x: number; // 0..1000 board space
  y: number;
}

export interface ValMap {
  uuid: string;
  name: string;
  minimap: string;
  splash: string;
  callouts: Callout[];
}

export interface Ability {
  slot: string; // Ability1, Ability2, Grenade, Ultimate
  name: string;
  icon: string;
}

export interface Agent {
  uuid: string;
  name: string;
  icon: string;
  role: string;
  abilities: Ability[];
}

const API = "https://valorant-api.com/v1";
const TTL = 24 * 3600 * 1000;

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const raw = localStorage.getItem(key);
  if (raw) {
    try {
      const { at, data } = JSON.parse(raw);
      if (Date.now() - at < TTL) return data as T;
    } catch {
      /* refetch */
    }
  }
  try {
    const data = await load();
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), data }));
    return data;
  } catch (e) {
    if (raw) return JSON.parse(raw).data as T; // stale but usable offline
    throw e;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function loadMaps(): Promise<ValMap[]> {
  return cached("fs.maps.v1", async () => {
    const res = await fetch(`${API}/maps`);
    const json = await res.json();
    return (json.data as any[])
      // Standard competitive maps have a tactical description (A/B/C sites) and a minimap.
      .filter((m) => m.tacticalDescription && m.displayIcon)
      .map((m) => ({
        uuid: m.uuid,
        name: m.displayName,
        minimap: m.displayIcon,
        splash: m.splash,
        callouts: ((m.callouts ?? []) as any[]).map((c) => ({
          name: c.regionName,
          region: c.superRegionName,
          // World -> minimap UV transform documented by valorant-api.com.
          x: (c.location.y * m.xMultiplier + m.xScalarToAdd) * 1000,
          y: (c.location.x * m.yMultiplier + m.yScalarToAdd) * 1000,
        })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

export function loadAgents(): Promise<Agent[]> {
  return cached("fs.agents.v1", async () => {
    const res = await fetch(`${API}/agents?isPlayableCharacter=true`);
    const json = await res.json();
    return (json.data as any[])
      .map((a) => ({
        uuid: a.uuid,
        name: a.displayName,
        icon: a.displayIcon,
        role: a.role?.displayName ?? "",
        abilities: ((a.abilities ?? []) as any[])
          .filter((ab) => ab.displayIcon && ab.slot !== "Passive")
          .map((ab) => ({ slot: ab.slot, name: ab.displayName, icon: ab.displayIcon })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export const SLOT_KEYS: Record<string, string> = {
  Grenade: "C",
  Ability1: "Q",
  Ability2: "E",
  Ultimate: "X",
};
