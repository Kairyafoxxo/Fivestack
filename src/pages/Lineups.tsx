import { ask, askText } from "../components/dialogs";
import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ImagePlus, Link2, Maximize, Plus, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import CommonLibrary from "../components/CommonLibrary";
import FolderTree, { type FolderRow, type FolderSel } from "../components/FolderTree";
import MapCanvas, { type MapApi } from "../components/MapCanvas";
import LineupPins, { nearestCallout } from "../components/LineupPins";
import { Modal, Tabs, Topbar } from "../components/ui";
import { db, newId, putImage, useCollection } from "../lib/db";
import { displayName, useApp } from "../lib/store";
import { useBlobUrl, youtubeId, type MediaRef } from "../lib/media";
import { SLOT_KEYS, type Agent } from "../lib/valorant";

interface Lineup {
  id: string;
  title: string;
  map: string;
  agent: string; // agent uuid
  ability: string; // slot
  side: "atk" | "def" | "any";
  site: string | null;
  from_x: number | null;
  from_y: number | null;
  to_x: number | null;
  to_y: number | null;
  description: string;
  media: MediaRef[];
  folder_id: string | null;
  /** Who last edited it (filled from the record). */
  owner_id: string;
}

const SITES = ["A", "B", "C", "Mid"];

export default function Lineups() {
  const { space, maps, agents } = useApp();
  const [folder, setFolder] = useState<FolderSel>("all");
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const { rows: recs } = useCollection<Omit<Lineup, "id" | "owner_id">>(space, "lineup");
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const rows: Lineup[] = useMemo(
    () =>
      recs
        .map((r) => ({ ...r.value, id: r.id, owner_id: r.author }))
        .filter((l) =>
          folder === "all" ? true : folder === null ? !l.folder_id || !known.has(l.folder_id) : l.folder_id === folder,
        ),
    [recs, folder, known],
  );
  const [filter, setFilter] = useState({ map: "", agent: "", side: "", site: "", q: "" });
  const [view, setView] = useState<"grid" | "map">("grid");
  const [editing, setEditing] = useState<Partial<Lineup> | null>(null);
  const [viewing, setViewing] = useState<Lineup | null>(null);
  const [common, setCommon] = useState(false);

  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!filter.map || r.map === filter.map) &&
          (!filter.agent || r.agent === filter.agent) &&
          (!filter.side || r.side === filter.side || r.side === "any") &&
          (!filter.site || r.site === filter.site) &&
          (!filter.q || (r.title + " " + r.description).toLowerCase().includes(filter.q.toLowerCase())),
      ),
    [rows, filter],
  );

  // With "All maps", show the map that has the most of the shown lineups.
  const busiestMap = useMemo(() => {
    const n = new Map<string, number>();
    for (const l of shown) if (l.to_x != null) n.set(l.map, (n.get(l.map) ?? 0) + 1);
    return [...n.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  }, [shown]);
  const mapForView = maps.find((m) => m.name === (filter.map || busiestMap || maps[0]?.name));

  return (
    <>
      <Topbar title="Lineups">
        <Tabs
          value={view}
          onChange={setView}
          options={[
            { id: "grid", label: "Cards" },
            { id: "map", label: "On the map" },
          ]}
        />
        <button className="btn" onClick={() => setCommon(true)}>
          <BookOpen size={16} /> Common lineups
        </button>
        <button
          className="btn primary"
          onClick={() =>
            setEditing({
              map: filter.map || maps[0]?.name,
              agent: filter.agent || agents[0]?.uuid,
              ability: "Ability1",
              side: "atk",
              site: "A",
              media: [],
              description: "",
              folder_id: typeof folder === "string" && folder !== "all" ? folder : null,
            })
          }
        >
          <Plus size={16} /> Add lineup
        </button>
      </Topbar>
      <div className="page" style={{ display: "grid", gridTemplateColumns: "230px 1fr", gap: 18 }}>
        <FolderTree kind="lineup" value={folder} onChange={setFolder} onFolders={setFolders} />
        <div className="col" style={{ gap: 14, minWidth: 0 }}>
          <div className="row">
            <select className="input" style={{ width: 150 }} value={filter.map} onChange={(e) => setFilter({ ...filter, map: e.target.value })}>
              <option value="">All maps</option>
              {maps.map((m) => (
                <option key={m.uuid}>{m.name}</option>
              ))}
            </select>
            <select className="input" style={{ width: 150 }} value={filter.agent} onChange={(e) => setFilter({ ...filter, agent: e.target.value })}>
              <option value="">All agents</option>
              {agents.map((a) => (
                <option key={a.uuid} value={a.uuid}>
                  {a.name}
                </option>
              ))}
            </select>
            <select className="input" style={{ width: 130 }} value={filter.side} onChange={(e) => setFilter({ ...filter, side: e.target.value })}>
              <option value="">Both sides</option>
              <option value="atk">Attack</option>
              <option value="def">Defense</option>
            </select>
            <select className="input" style={{ width: 110 }} value={filter.site} onChange={(e) => setFilter({ ...filter, site: e.target.value })}>
              <option value="">Any site</option>
              {SITES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input className="input grow" style={{ minWidth: 160 }} placeholder="Search" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          </div>

          {view === "grid" ? (
            shown.length ? (
              <div className="grid">
                {shown.map((l) => (
                  <LineupCard key={l.id} l={l} agent={agents.find((a) => a.uuid === l.agent)} onOpen={() => setViewing(l)} />
                ))}
              </div>
            ) : (
              <div className="empty">
                <strong>No lineups match</strong>
                <span>Add one with the button at the top. Teammates' lineups show up here too.</span>
              </div>
            )
          ) : (
            <div className="card" style={{ height: "calc(100vh - 190px)", padding: 0, overflow: "hidden", display: "flex" }}>
              {!filter.map && <div className="small muted" style={{ position: "absolute", padding: 10 }}>Showing {mapForView?.name}. Pick a map above.</div>}
              <MapCanvas image={mapForView?.minimap} callouts={mapForView?.callouts} showCallouts>
                {(k) =>
                  shown
                    .filter((l) => l.map === mapForView?.name && l.to_x != null)
                    .map((l) => {
                      const a = agents.find((x) => x.uuid === l.agent);
                      const ab = a?.abilities.find((x) => x.slot === l.ability);
                      const from = l.from_x != null ? { x: l.from_x, y: l.from_y! } : null;
                      const to = { x: l.to_x!, y: l.to_y! };
                      const open = (e: React.PointerEvent) => (e.stopPropagation(), setViewing(l));
                      return (
                        <g key={l.id} className="map-lineup">
                          <LineupPins from={from} to={to} k={k} agentIcon={a?.icon} abilityIcon={ab?.icon} />
                          {/* Invisible hit areas over the pin icons and dots. */}
                          {[from, to].map(
                            (p, i) =>
                              p && (
                                <g key={i} style={{ cursor: "pointer" }} onPointerDown={open}>
                                  <circle cx={p.x} cy={p.y - 29 / k} r={15 / k} fill="transparent" />
                                  <circle cx={p.x} cy={p.y} r={8 / k} fill="transparent" />
                                </g>
                              ),
                          )}
                          <title>{l.title}</title>
                        </g>
                      );
                    })
                }
              </MapCanvas>
            </div>
          )}
        </div>
      </div>
      {common && <CommonLibrary onClose={() => setCommon(false)} />}
      {editing && <LineupEditor initial={editing} folders={folders} others={rows} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
      {viewing && (
        <LineupViewer
          l={viewing}
          onClose={() => setViewing(null)}
          onEdit={() => (setEditing(viewing), setViewing(null))}
          onDeleted={() => setViewing(null)}
        />
      )}
    </>
  );
}

function LineupCard({ l, agent, onOpen }: { l: Lineup; agent?: Agent; onOpen: () => void }) {
  const first = l.media.find((m) => m.kind === "image");
  const url = useBlobUrl(first?.src);
  const ab = agent?.abilities.find((a) => a.slot === l.ability);
  return (
    <div className="tile" onClick={onOpen}>
      <div className="thumb" style={{ backgroundImage: url ? `url(${url})` : undefined }}>
        {!url && ab && <img src={ab.icon} style={{ width: 56, opacity: 0.6 }} />}
      </div>
      <div className="meta">
        <span className="title">{l.title}</span>
        <span className="small muted">
          {agent?.name} {SLOT_KEYS[l.ability] ?? ""} · {l.map}
          {l.site ? ` ${l.site}` : ""} · {l.side === "atk" ? "Attack" : l.side === "def" ? "Defense" : "Both"}
        </span>
      </div>
    </div>
  );
}

function MediaView({ m }: { m: MediaRef }) {
  const blob = useBlobUrl(m.kind === "image" ? m.src : null);
  if (m.kind === "image") return blob ? <img src={blob} style={{ width: "100%", borderRadius: 8 }} /> : null;
  const url = m.src;
  if (m.kind === "youtube") {
    const id = youtubeId(url);
    return id ? (
      <iframe style={{ width: "100%", aspectRatio: "16/9", border: 0, borderRadius: 8 }} src={`https://www.youtube-nocookie.com/embed/${id}`} allowFullScreen />
    ) : null;
  }
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {url}
    </a>
  );
}

function LineupViewer({ l, onClose, onEdit, onDeleted }: { l: Lineup; onClose: () => void; onEdit: () => void; onDeleted: () => void }) {
  const { agents, maps, names, me, space } = useApp();
  const agent = agents.find((a) => a.uuid === l.agent);
  const ab = agent?.abilities.find((a) => a.slot === l.ability);
  const map = maps.find((m) => m.name === l.map);
  return (
    <Modal title={l.title} onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 16 }}>
        <div className="col">
          {l.media.length ? l.media.map((m, i) => <MediaView key={i} m={m} />) : <div className="muted">No screenshots or videos.</div>}
        </div>
        <div className="col">
          <div className="row">
            {ab && <img src={ab.icon} style={{ width: 32 }} />}
            <strong>
              {agent?.name} · {ab?.name}
            </strong>
          </div>
          <span className="muted small">
            {l.map} {l.site ?? ""} · {l.side === "atk" ? "Attack" : l.side === "def" ? "Defense" : "Both sides"} · last edited by{" "}
            {displayName(names, l.owner_id, me)}
          </span>
          <div style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{l.description}</div>
          {map && l.to_x != null && (
            <div style={{ height: 320, display: "flex", borderRadius: 8, overflow: "hidden", background: "#0b0d11" }}>
              <MapCanvas image={map.minimap} callouts={map.callouts} showCallouts>
                {(k) => (
                  <LineupPins
                    from={l.from_x != null ? { x: l.from_x, y: l.from_y! } : null}
                    to={{ x: l.to_x!, y: l.to_y! }}
                    k={k}
                    agentIcon={agent?.icon}
                    abilityIcon={ab?.icon}
                  />
                )}
              </MapCanvas>
            </div>
          )}
          <div className="row">
            <button className="btn" onClick={onEdit}>
              Edit
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                if (!(await ask("Delete this lineup?", { message: "It's deleted for the whole team.", ok: "Delete" }))) return;
                await db.del(space, "lineup", l.id);
                onDeleted();
              }}
            >
              <Trash2 size={15} /> Delete
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function LineupEditor({
  initial,
  folders,
  others = [],
  onClose,
  onSaved,
}: {
  initial: Partial<Lineup>;
  folders: FolderRow[];
  /** The team's other lineups, drawn faintly for reference. */
  others?: Lineup[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { maps, agents, space, showToast } = useApp();
  const [l, setL] = useState<Partial<Lineup>>(initial);
  const [placing, setPlacing] = useState<"from" | "to">(initial.from_x != null && initial.to_x == null ? "to" : "from");
  const [showCallouts, setShowCallouts] = useState(true);
  const [showOthers, setShowOthers] = useState(true);
  const mapApi = useRef<MapApi | null>(null);
  const dragging = useRef<"from" | "to" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const map = maps.find((m) => m.name === l.map);
  const agent = agents.find((a) => a.uuid === l.agent);
  const set = (p: Partial<Lineup>) => setL({ ...l, ...p });

  const fileInput = useRef<HTMLInputElement>(null);
  const addImages = async (files: Iterable<File>) => {
    const added: MediaRef[] = [];
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      setBusy("Adding image");
      try {
        added.push({ kind: "image", src: await putImage(space, f) });
      } catch (e) {
        showToast(String(e));
      }
    }
    setBusy(null);
    if (added.length) setL((cur) => ({ ...cur, media: [...(cur.media ?? []), ...added] }));
  };

  const save = async () => {
    const ab0 = agent?.abilities.find((x) => x.slot === l.ability);
    const auto = ab0 && l.to_x != null && l.from_x != null
      ? `${ab0.name} ${label(nearestCallout(map?.callouts, { x: l.to_x, y: l.to_y! }))} from ${label(nearestCallout(map?.callouts, { x: l.from_x, y: l.from_y! }))}`
      : "";
    if (!l.title?.trim() && auto) l.title = auto;
    if (!l.title?.trim()) return showToast("Give the lineup a name");
    setBusy("Saving");
    const body = {
      title: l.title.trim(),
      map: l.map ?? "",
      agent: l.agent ?? "",
      ability: l.ability ?? "Ability1",
      side: l.side ?? "atk",
      site: l.site ?? null,
      from_x: l.from_x ?? null,
      from_y: l.from_y ?? null,
      to_x: l.to_x ?? null,
      to_y: l.to_y ?? null,
      description: l.description ?? "",
      media: l.media ?? [],
      folder_id: l.folder_id ?? null,
    };
    try {
      await db.put(space, "lineup", l.id ?? newId(), body);
      onSaved();
    } catch (e) {
      showToast(String(e));
    }
    setBusy(null);
  };

  const ab = agent?.abilities.find((x) => x.slot === l.ability);
  const from = l.from_x != null ? { x: l.from_x, y: l.from_y! } : null;
  const to = l.to_x != null ? { x: l.to_x, y: l.to_y! } : null;
  const label = (c: { name: string; region: string } | null) =>
    !c ? null : c.name.toLowerCase().includes(c.region.toLowerCase()) ? c.name : `${c.region} ${c.name}`;
  const standAt = label(nearestCallout(map?.callouts, from));
  const landAt = label(nearestCallout(map?.callouts, to));

  const setSpot = (which: "from" | "to", p: { x: number; y: number }) => {
    const q = { x: Math.round(Math.min(1000, Math.max(0, p.x)) * 10) / 10, y: Math.round(Math.min(1000, Math.max(0, p.y)) * 10) / 10 };
    setL((cur) => {
      const next = which === "from" ? { ...cur, from_x: q.x, from_y: q.y } : { ...cur, to_x: q.x, to_y: q.y };
      // Fill the site from where it lands, if not set yet.
      if (which === "to" && !cur.site) {
        const c = nearestCallout(map?.callouts, q);
        if (c && SITES.includes(c.region)) next.site = c.region;
      }
      return next;
    });
  };

  // Arrow keys nudge the active spot (Shift = bigger steps).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      const cur = placing === "from" ? from : to;
      if (!cur) return;
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) / (mapApi.current?.k ?? 1); // 1 screen pixel (Shift: 10)
      setSpot(placing, { x: cur.x + d[0] * step, y: cur.y + d[1] * step });
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const hitSpot = (p: { x: number; y: number }, k: number): "from" | "to" | null => {
    const r = 16 / k;
    // The pin icon floats ~29px above the dot; grabbing either works.
    const near = (s: { x: number; y: number } | null) =>
      !!s && (Math.hypot(s.x - p.x, s.y - p.y) < r || Math.hypot(s.x - p.x, s.y - 29 / k - p.y) < r);
    if (near(to)) return "to";
    if (near(from)) return "from";
    return null;
  };

  return (
    <Modal title={l.id ? "Edit lineup" : "Add lineup"} onClose={onClose}>
      <div
        style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 360px", gap: 16 }}
        onPaste={(e) => {
          const imgs = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (imgs.length) (e.preventDefault(), addImages(imgs));
        }}
      >
        <div className="col" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <button className={"spot-btn" + (placing === "from" ? " active" : "")} onClick={() => setPlacing("from")}>
              <span className="dot" style={{ background: "#f5b942" }} />
              <span className="col" style={{ gap: 0, alignItems: "flex-start" }}>
                <strong>1. Where you stand</strong>
                <span className="small muted">{standAt ?? "Click the map"}</span>
              </span>
            </button>
            <button className={"spot-btn" + (placing === "to" ? " active" : "")} onClick={() => setPlacing("to")}>
              <span className="dot" style={{ background: "#ff4655" }} />
              <span className="col" style={{ gap: 0, alignItems: "flex-start" }}>
                <strong>2. Where it lands</strong>
                <span className="small muted">{landAt ?? "Click the map"}</span>
              </span>
            </button>
            <div className="grow" />
            <button className="icon-btn" title="Zoom in" onClick={() => mapApi.current?.zoom(1 / 1.5)}>
              <ZoomIn size={17} />
            </button>
            <button className="icon-btn" title="Zoom out" onClick={() => mapApi.current?.zoom(1.5)}>
              <ZoomOut size={17} />
            </button>
            <button className="icon-btn" title="Show whole map" onClick={() => mapApi.current?.fit()}>
              <Maximize size={17} />
            </button>
          </div>
          <div className="lineup-map">
            <MapCanvas
              api={mapApi}
              image={map?.minimap}
              callouts={map?.callouts}
              showCallouts={showCallouts}
              cursor={dragging.current ? "grabbing" : "crosshair"}
              onDown={(p) => {
                const k = mapApi.current?.k ?? 1;
                const hit = hitSpot(p, k);
                if (hit) {
                  dragging.current = hit;
                  setPlacing(hit);
                  return;
                }
                setSpot(placing, p);
                dragging.current = placing;
                // After placing where you stand, go straight to where it lands.
                if (placing === "from" && l.to_x == null) setTimeout(() => setPlacing("to"), 0);
              }}
              onMove={(p) => dragging.current && setSpot(dragging.current, p)}
              onUp={() => (dragging.current = null)}
            >
              {(k) => (
                <>
                  {showOthers &&
                    others
                      .filter((o) => o.id !== l.id && o.map === l.map && o.from_x != null && o.to_x != null)
                      .map((o) => {
                        const oa = agents.find((x) => x.uuid === o.agent);
                        return (
                          <g key={o.id} opacity={0.3}>
                            <LineupPins
                              from={{ x: o.from_x!, y: o.from_y! }}
                              to={{ x: o.to_x!, y: o.to_y! }}
                              k={k}
                              agentIcon={oa?.icon}
                              abilityIcon={oa?.abilities.find((x) => x.slot === o.ability)?.icon}
                            />
                          </g>
                        );
                      })}
                  <LineupPins from={from} to={to} k={k} agentIcon={agent?.icon} abilityIcon={ab?.icon} active={placing} />
                </>
              )}
            </MapCanvas>
            {from && to && (
              <div className="lineup-map-actions">
                <button className="btn small" onClick={() => mapApi.current?.focus(from, 6)}>Zoom to stand spot</button>
                <button className="btn small" onClick={() => mapApi.current?.focus(to, 6)}>Zoom to landing spot</button>
              </div>
            )}
          </div>
          <div className="row small muted">
            <span className="grow">
              Click to place, drag a pin to adjust, arrow keys to nudge. Scroll to zoom (up to 14x), right-drag to pan.
            </span>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={showCallouts} onChange={(e) => setShowCallouts(e.target.checked)} /> Callouts
            </label>
            <label className="row" style={{ gap: 6 }} title="Show the team's other lineups on this map, faded">
              <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} /> Other lineups
            </label>
          </div>
        </div>

        <div className="col">
          <label className="field">
            Name
            <input
              className="input"
              autoFocus
              placeholder={standAt && landAt && ab ? `${ab.name} ${landAt} from ${standAt}` : "e.g. Recon A site from A main"}
              value={l.title ?? ""}
              onChange={(e) => set({ title: e.target.value })}
            />
          </label>
          <div className="row">
            <label className="field grow">
              Map
              <select className="input" value={l.map} onChange={(e) => set({ map: e.target.value })}>
                {maps.map((m) => (
                  <option key={m.uuid}>{m.name}</option>
                ))}
              </select>
            </label>
            <label className="field grow">
              Agent
              <select className="input" value={l.agent} onChange={(e) => set({ agent: e.target.value })}>
                {agents.map((a) => (
                  <option key={a.uuid} value={a.uuid}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="field">
            Ability
            <div className="ability-row">
              {agent?.abilities.map((a) => (
                <button
                  key={a.slot}
                  title={a.name}
                  className={l.ability === a.slot ? "armed" : ""}
                  onClick={() => set({ ability: a.slot })}
                >
                  <img src={a.icon} draggable={false} />
                  <span>{SLOT_KEYS[a.slot] ?? ""}</span>
                </button>
              ))}
            </div>
            <span className="small muted">{ab?.name}</span>
          </div>
          <div className="row">
            <label className="field grow">
              Side
              <select className="input" value={l.side} onChange={(e) => set({ side: e.target.value as Lineup["side"] })}>
                <option value="atk">Attack</option>
                <option value="def">Defense</option>
                <option value="any">Both</option>
              </select>
            </label>
            <label className="field grow">
              Site
              <select className="input" value={l.site ?? ""} onChange={(e) => set({ site: e.target.value || null })}>
                <option value="">None</option>
                {SITES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="field grow">
              Folder
              <select className="input" value={l.folder_id ?? ""} onChange={(e) => set({ folder_id: e.target.value || null })}>
                <option value="">Unfiled</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            How to throw it
            <textarea
              className="input"
              rows={4}
              placeholder="Stand in the corner by the box, aim at the top of the antenna, 2 bounces, full charge..."
              value={l.description ?? ""}
              onChange={(e) => set({ description: e.target.value })}
            />
          </label>
          <div className="row">
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => (addImages(e.target.files ?? []), (e.target.value = ""))}
            />
            <button className="btn" onClick={() => fileInput.current?.click()} title="Or paste a screenshot with Ctrl+V">
              <ImagePlus size={15} /> Screenshots
            </button>
            <button
              className="btn"
              onClick={async () => {
                const url = await askText("Add a link", { label: "YouTube or other link", placeholder: "https://youtu.be/...", ok: "Add" });
                if (!url) return;
                set({ media: [...(l.media ?? []), { kind: youtubeId(url) ? "youtube" : "link", src: url }] });
              }}
            >
              <Link2 size={15} /> YouTube / link
            </button>
            {busy && <span className="muted small">{busy}...</span>}
          </div>
          <span className="small muted">Tip: paste a screenshot of your crosshair placement with Ctrl+V.</span>
          {!!l.media?.length && (
            <div className="col small">
              {l.media.map((m, i) => (
                <div className="row" key={i}>
                  <span className="grow muted">{m.kind === "image" ? "Screenshot" : m.src}</span>
                  <button className="icon-btn" onClick={() => set({ media: l.media!.filter((_, j) => j !== i) })}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="grow" />
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={!!busy} onClick={save}>
              Save lineup
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
