import { useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Map as MapIcon, Save } from "lucide-react";
import MapCanvas from "./MapCanvas";
import { Modal, Tabs } from "./ui";
import { uid } from "./Board";
import { COMMON_LINEUPS, COMMON_SETUPS, howToUrl, type CommonLineup, type CommonSetup } from "../data/common";
import { db, newId } from "../lib/db";
import { spaceName, useApp } from "../lib/store";
import { SLOT_KEYS, type Agent, type ValMap } from "../lib/valorant";

type Pt = { x: number; y: number };

function calloutPt(map: ValMap | undefined, name: string, i = 0): Pt | null {
  const c = map?.callouts.find((c) => `${c.region} ${c.name}` === name);
  if (!c) return null;
  // Spread pieces that share a callout so their icons don't overlap.
  const a = i * 2.1;
  const r = i ? 22 : 0;
  return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
}

function ability(agents: Agent[], agentName: string, abilityName: string) {
  const agent = agents.find((a) => a.name === agentName);
  const ab = agent?.abilities.find((x) => x.name.toLowerCase() === abilityName.toLowerCase());
  return { agent, ab };
}

/** Starter pack of common lineups and sentinel setups. */
export default function CommonLibrary({ onClose }: { onClose: () => void }) {
  const { maps, agents } = useApp();
  const [tab, setTab] = useState<"lineups" | "setups">("lineups");
  const [map, setMap] = useState("");
  const [agent, setAgent] = useState("");
  const [open, setOpen] = useState<{ kind: "lineup"; item: CommonLineup } | { kind: "setup"; item: CommonSetup } | null>(null);

  const lineups = useMemo(() => COMMON_LINEUPS.filter((l) => (!map || l.map === map) && (!agent || l.agent === agent)), [map, agent]);
  const setups = useMemo(() => COMMON_SETUPS.filter((s) => (!map || s.map === map) && (!agent || s.agent === agent)), [map, agent]);
  const agentNames = useMemo(
    () => [...new Set((tab === "lineups" ? COMMON_LINEUPS : COMMON_SETUPS).map((x) => x.agent))].sort(),
    [tab],
  );
  const mapNames = useMemo(() => [...new Set([...COMMON_LINEUPS, ...COMMON_SETUPS].map((x) => x.map))].sort(), []);

  return (
    <Modal title="Common lineups and setups" onClose={onClose}>
      <div className="row">
        <Tabs
          value={tab}
          onChange={(t) => (setTab(t), setAgent(""))}
          options={[
            { id: "lineups", label: `Lineups (${COMMON_LINEUPS.length})` },
            { id: "setups", label: `Sentinel setups (${COMMON_SETUPS.length})` },
          ]}
        />
        <select className="input" style={{ width: 150 }} value={map} onChange={(e) => setMap(e.target.value)}>
          <option value="">All maps</option>
          {mapNames.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <div className="row" style={{ gap: 4 }}>
          <button className={"btn small" + (agent === "" ? " primary" : "")} onClick={() => setAgent("")}>
            All
          </button>
          {agentNames.map((n) => {
            const a = agents.find((x) => x.name === n);
            return (
              <button key={n} title={n} className={"icon-btn" + (agent === n ? " active" : "")} onClick={() => setAgent(n)} style={{ width: 36, height: 36, padding: 2 }}>
                {a ? <img src={a.icon} style={{ width: "100%", borderRadius: 6 }} /> : n.slice(0, 2)}
              </button>
            );
          })}
        </div>
      </div>
      <span className="small muted">
        Well-known spots placed by map callout. Hit "How to throw" for the exact aim, then save it to your library and add your own screenshot.
      </span>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
        {tab === "lineups"
          ? lineups.map((l, i) => {
              const { agent: a, ab } = ability(agents, l.agent, l.ability);
              return (
                <div key={i} className="tile" onClick={() => setOpen({ kind: "lineup", item: l })}>
                  <div className="meta">
                    <div className="row" style={{ gap: 8 }}>
                      {a && <img src={a.icon} style={{ width: 34, borderRadius: 6 }} />}
                      {ab && <img src={ab.icon} style={{ width: 26 }} />}
                      <span className="title grow" style={{ whiteSpace: "normal" }}>
                        {l.title}
                      </span>
                    </div>
                    <span className="small muted">
                      {l.agent} {ab ? SLOT_KEYS[ab.slot] ?? "" : ""} · {l.map} {l.site} · {l.side === "atk" ? "Attack" : "Defense"}
                    </span>
                  </div>
                </div>
              );
            })
          : setups.map((s, i) => {
              const a = agents.find((x) => x.name === s.agent);
              return (
                <div key={i} className="tile" onClick={() => setOpen({ kind: "setup", item: s })}>
                  <div className="meta">
                    <div className="row" style={{ gap: 8 }}>
                      {a && <img src={a.icon} style={{ width: 34, borderRadius: 6 }} />}
                      <span className="title grow">
                        {s.map} {s.title}
                      </span>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      {s.pieces.map((p, j) => {
                        const ab = a?.abilities.find((x) => x.name.toLowerCase() === p.ability.toLowerCase());
                        return ab ? <img key={j} src={ab.icon} title={p.ability} style={{ width: 20 }} /> : null;
                      })}
                      <span className="small muted">{s.agent}</span>
                    </div>
                  </div>
                </div>
              );
            })}
      </div>
      {open?.kind === "lineup" && <LineupDetail l={open.item} maps={maps} agents={agents} onClose={() => setOpen(null)} />}
      {open?.kind === "setup" && <SetupDetail s={open.item} maps={maps} agents={agents} onClose={() => setOpen(null)} />}
    </Modal>
  );
}

function LineupDetail({ l, maps, agents, onClose }: { l: CommonLineup; maps: ValMap[]; agents: Agent[]; onClose: () => void }) {
  const { space, teams, showToast } = useApp();
  const map = maps.find((m) => m.name === l.map);
  const { agent, ab } = ability(agents, l.agent, l.ability);
  const from = calloutPt(map, l.from);
  const to = calloutPt(map, l.to, l.from === l.to ? 1 : 0);
  const url = howToUrl(l.agent, l.ability, l.map, l.title);

  const save = async () => {
    if (!agent || !ab) return showToast("Agent data is still loading");
    await db.put(space, "lineup", newId(), {
      title: l.title,
      map: l.map,
      agent: agent.uuid,
      ability: ab.slot,
      side: l.side,
      site: l.site,
      from_x: from?.x ?? null,
      from_y: from?.y ?? null,
      to_x: to?.x ?? null,
      to_y: to?.y ?? null,
      description: `${l.note}\n\nFrom ${l.from} to ${l.to}. Starter pack spot: open the video link for the exact aim, then add your own screenshot.`,
      media: [{ kind: "link", src: url }],
      folder_id: null,
    });
    showToast(`Saved to ${spaceName(teams, space)}`);
    onClose();
  };

  return (
    <Modal title={l.title} onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 16 }}>
        <div style={{ height: 480, display: "flex", borderRadius: 8, overflow: "hidden", background: "#0b0d11" }}>
          <MapCanvas image={map?.minimap} callouts={map?.callouts} showCallouts>
            {from && to && <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#f5b942" strokeWidth={3} strokeDasharray="8 6" />}
            {from && <circle cx={from.x} cy={from.y} r={9} fill="#f5b942" />}
            {to && (
              <g>
                <rect x={to.x - 15} y={to.y - 15} width={30} height={30} rx={6} fill="#111" stroke="#ff4655" strokeWidth={2} />
                {ab && <image href={ab.icon} x={to.x - 11} y={to.y - 11} width={22} height={22} />}
              </g>
            )}
          </MapCanvas>
        </div>
        <div className="col">
          <div className="row">
            {agent && <img src={agent.icon} style={{ width: 40, borderRadius: 8 }} />}
            <strong>
              {l.agent} · {ab?.name ?? l.ability} {ab ? `(${SLOT_KEYS[ab.slot] ?? ""})` : ""}
            </strong>
          </div>
          <span className="small muted">
            {l.map} {l.site} · {l.side === "atk" ? "Attack" : "Defense"} · from <strong>{l.from}</strong> to <strong>{l.to}</strong>
          </span>
          <span>{l.note}</span>
          <button className="btn" onClick={() => openUrl(url)}>
            <ExternalLink size={14} /> How to throw (video)
          </button>
          <button className="btn primary" onClick={save}>
            <Save size={14} /> Save to {spaceName(teams, space)}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function SetupDetail({ s, maps, agents, onClose }: { s: CommonSetup; maps: ValMap[]; agents: Agent[]; onClose: () => void }) {
  const { space, teams, showToast } = useApp();
  const map = maps.find((m) => m.name === s.map);
  const agent = agents.find((a) => a.name === s.agent);
  const counts: Record<string, number> = {};
  const placed = s.pieces.map((p) => {
    const i = (counts[p.at] = (counts[p.at] ?? -1) + 1);
    const ab = agent?.abilities.find((x) => x.name.toLowerCase() === p.ability.toLowerCase());
    return { ...p, ab, pt: calloutPt(map, p.at, i) };
  });
  const url = howToUrl(s.agent, "setup", s.map, `${s.site} site`);

  const saveAsPlan = async () => {
    if (!agent) return showToast("Agent data is still loading");
    const objects = placed
      .filter((p) => p.ab && p.pt)
      .map((p) => ({ id: uid(), kind: "ability", x: p.pt!.x, y: p.pt!.y, agent: agent.uuid, slot: p.ab!.slot, side: "def" }));
    const note = [s.note, "", ...s.pieces.map((p) => `${p.ability}: ${p.at}${p.note ? ` (${p.note})` : ""}`)].join("\n");
    await db.put(space, "plan", newId(), {
      title: `${s.agent} ${s.title}`,
      map: s.map,
      side: "def",
      folder_id: null,
      data: { steps: [{ id: uid(), name: "Setup", note, objects }] },
    });
    showToast(`Saved as a plan in ${spaceName(teams, space)}. Open Strat planner to tweak it.`);
    onClose();
  };

  return (
    <Modal title={`${s.agent}: ${s.map} ${s.title}`} onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 16 }}>
        <div style={{ height: 480, display: "flex", borderRadius: 8, overflow: "hidden", background: "#0b0d11" }}>
          <MapCanvas image={map?.minimap} callouts={map?.callouts} showCallouts>
            {placed.map(
              (p, i) =>
                p.pt && (
                  <g key={i}>
                    <rect x={p.pt.x - 15} y={p.pt.y - 15} width={30} height={30} rx={6} fill="#111" stroke="#2fd5b0" strokeWidth={2} />
                    {p.ab && <image href={p.ab.icon} x={p.pt.x - 11} y={p.pt.y - 11} width={22} height={22} />}
                  </g>
                ),
            )}
          </MapCanvas>
        </div>
        <div className="col">
          <div className="row">
            {agent && <img src={agent.icon} style={{ width: 40, borderRadius: 8 }} />}
            <strong>{s.agent} setup</strong>
          </div>
          <span>{s.note}</span>
          <div className="col" style={{ gap: 6 }}>
            {placed.map((p, i) => (
              <div key={i} className="row small">
                {p.ab && <img src={p.ab.icon} style={{ width: 20 }} />}
                <span>
                  <strong>{p.ability}</strong> at {p.at}
                  {p.note ? <span className="muted"> ({p.note})</span> : null}
                </span>
              </div>
            ))}
          </div>
          <button className="btn" onClick={() => openUrl(url)}>
            <ExternalLink size={14} /> Watch setups (video)
          </button>
          <button className="btn primary" onClick={saveAsPlan}>
            <MapIcon size={14} /> Save as plan in {spaceName(teams, space)}
          </button>
        </div>
      </div>
    </Modal>
  );
}
