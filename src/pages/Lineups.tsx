import { useCallback, useEffect, useMemo, useState } from "react";
import { ImagePlus, Link2, Plus, Trash2, Video } from "lucide-react";
import FolderTree, { type FolderRow, type FolderSel } from "../components/FolderTree";
import MapCanvas from "../components/MapCanvas";
import { Modal, NeedsAccount, Tabs, Topbar } from "../components/ui";
import { sb } from "../lib/supabase";
import { displayName, inSpace, useApp } from "../lib/store";
import { pickFiles, signedUrl, uploadLocalFile, youtubeId, type MediaRef } from "../lib/media";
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
  owner_id: string;
  team_id: string | null;
}

const SITES = ["A", "B", "C", "Mid"];

export default function Lineups() {
  const { session, space, maps, agents } = useApp();
  const [folder, setFolder] = useState<FolderSel>("all");
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [rows, setRows] = useState<Lineup[]>([]);
  const [filter, setFilter] = useState({ map: "", agent: "", side: "", site: "", q: "" });
  const [view, setView] = useState<"grid" | "map">("grid");
  const [editing, setEditing] = useState<Partial<Lineup> | null>(null);
  const [viewing, setViewing] = useState<Lineup | null>(null);

  const load = useCallback(async () => {
    const c = sb();
    if (!c || !session) return;
    let q = inSpace(c.from("lineups").select("*"), space, session.user.id);
    if (folder === null) q = q.is("folder_id", null);
    else if (folder !== "all") q = q.eq("folder_id", folder);
    const { data } = await q.order("created_at", { ascending: false });
    setRows((data ?? []) as Lineup[]);
  }, [session, space, folder]);

  useEffect(() => {
    load();
    const c = sb();
    if (!c) return;
    const ch = c
      .channel("lineups-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "lineups" }, () => load())
      .subscribe();
    return () => {
      c.removeChannel(ch);
    };
  }, [load]);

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

  if (!session) return (<><Topbar title="Lineups" /><div className="page"><NeedsAccount what="lineups" /></div></>);

  const mapForView = maps.find((m) => m.name === (filter.map || maps[0]?.name));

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
                {shown
                  .filter((l) => l.map === mapForView?.name && l.to_x != null)
                  .map((l) => {
                    const a = agents.find((x) => x.uuid === l.agent);
                    const ab = a?.abilities.find((x) => x.slot === l.ability);
                    return (
                      <g key={l.id} style={{ cursor: "pointer" }} onPointerDown={(e) => (e.stopPropagation(), setViewing(l))}>
                        {l.from_x != null && (
                          <>
                            <line x1={l.from_x} y1={l.from_y!} x2={l.to_x!} y2={l.to_y!} stroke="#f5b942" strokeWidth={2} strokeDasharray="6 5" />
                            <circle cx={l.from_x} cy={l.from_y!} r={6} fill="#f5b942" />
                          </>
                        )}
                        <rect x={l.to_x! - 13} y={l.to_y! - 13} width={26} height={26} rx={6} fill="#111" stroke="#ff4655" strokeWidth={2} />
                        {ab && <image href={ab.icon} x={l.to_x! - 10} y={l.to_y! - 10} width={20} height={20} />}
                        <title>{l.title}</title>
                      </g>
                    );
                  })}
              </MapCanvas>
            </div>
          )}
        </div>
      </div>
      {editing && <LineupEditor initial={editing} folders={folders} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />}
      {viewing && (
        <LineupViewer
          l={viewing}
          onClose={() => setViewing(null)}
          onEdit={() => (setEditing(viewing), setViewing(null))}
          onDeleted={() => (setViewing(null), load())}
        />
      )}
    </>
  );
}

function useSigned(ref?: MediaRef) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!ref) return;
    if (ref.kind === "image" || ref.kind === "video") signedUrl(ref.src).then(setUrl);
    else setUrl(ref.src);
  }, [ref]);
  return url;
}

function LineupCard({ l, agent, onOpen }: { l: Lineup; agent?: Agent; onOpen: () => void }) {
  const first = l.media.find((m) => m.kind === "image");
  const url = useSigned(first);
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
  const url = useSigned(m);
  if (!url) return null;
  if (m.kind === "image") return <img src={url} style={{ width: "100%", borderRadius: 8 }} />;
  if (m.kind === "video") return <video src={url} controls style={{ width: "100%", borderRadius: 8 }} />;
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
  const { agents, maps, profiles, session } = useApp();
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
            {l.map} {l.site ?? ""} · {l.side === "atk" ? "Attack" : l.side === "def" ? "Defense" : "Both sides"} · added by{" "}
            {displayName(profiles, l.owner_id)}
          </span>
          <div style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{l.description}</div>
          {map && l.to_x != null && (
            <div style={{ height: 320, display: "flex", borderRadius: 8, overflow: "hidden", background: "#0b0d11" }}>
              <MapCanvas image={map.minimap}>
                {l.from_x != null && <line x1={l.from_x} y1={l.from_y!} x2={l.to_x} y2={l.to_y!} stroke="#f5b942" strokeWidth={3} strokeDasharray="8 6" />}
                {l.from_x != null && <circle cx={l.from_x} cy={l.from_y!} r={9} fill="#f5b942" />}
                <circle cx={l.to_x} cy={l.to_y!} r={11} fill="#ff4655" />
              </MapCanvas>
            </div>
          )}
          <div className="row">
            <button className="btn" onClick={onEdit}>
              Edit
            </button>
            {session?.user.id === l.owner_id && (
              <button
                className="btn danger"
                onClick={async () => {
                  if (!confirm("Delete this lineup?")) return;
                  await sb()!.from("lineups").delete().eq("id", l.id);
                  onDeleted();
                }}
              >
                <Trash2 size={15} /> Delete
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function LineupEditor({
  initial,
  folders,
  onClose,
  onSaved,
}: {
  initial: Partial<Lineup>;
  folders: FolderRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { maps, agents, space, showToast } = useApp();
  const [l, setL] = useState<Partial<Lineup>>(initial);
  const [placing, setPlacing] = useState<"from" | "to">(initial.to_x != null ? "from" : "to");
  const [busy, setBusy] = useState<string | null>(null);
  const map = maps.find((m) => m.name === l.map);
  const agent = agents.find((a) => a.uuid === l.agent);
  const set = (p: Partial<Lineup>) => setL({ ...l, ...p });

  const addFiles = async (kind: "image" | "video") => {
    const files = await pickFiles(kind);
    const added: MediaRef[] = [];
    for (const f of files) {
      try {
        const path = await uploadLocalFile(f, space, "lineups", (pct) => setBusy(`Uploading ${pct}%`));
        added.push({ kind, src: path });
      } catch (e) {
        showToast(String(e));
      }
    }
    setBusy(null);
    setL((cur) => ({ ...cur, media: [...(cur.media ?? []), ...added] }));
  };

  const save = async () => {
    if (!l.title?.trim()) return showToast("Give the lineup a name");
    setBusy("Saving");
    const body = {
      title: l.title.trim(),
      map: l.map,
      agent: l.agent,
      ability: l.ability,
      side: l.side,
      site: l.site,
      from_x: l.from_x ?? null,
      from_y: l.from_y ?? null,
      to_x: l.to_x ?? null,
      to_y: l.to_y ?? null,
      description: l.description ?? "",
      media: l.media ?? [],
      folder_id: l.folder_id ?? null,
      updated_at: new Date().toISOString(),
    };
    const q = l.id ? sb()!.from("lineups").update(body).eq("id", l.id) : sb()!.from("lineups").insert({ ...body, team_id: space });
    const { error } = await q;
    setBusy(null);
    if (error) return showToast(error.message);
    onSaved();
  };

  return (
    <Modal title={l.id ? "Edit lineup" : "Add lineup"} onClose={onClose}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 420px", gap: 16 }}>
        <div className="col">
          <label className="field">
            Name
            <input className="input" autoFocus placeholder="e.g. Sova recon from A main to site" value={l.title ?? ""} onChange={(e) => set({ title: e.target.value })} />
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
          <div className="row">
            <label className="field grow">
              Ability
              <select className="input" value={l.ability} onChange={(e) => set({ ability: e.target.value })}>
                {agent?.abilities.map((a) => (
                  <option key={a.slot} value={a.slot}>
                    {SLOT_KEYS[a.slot] ?? ""} {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Side
              <select className="input" value={l.side} onChange={(e) => set({ side: e.target.value as Lineup["side"] })}>
                <option value="atk">Attack</option>
                <option value="def">Defense</option>
                <option value="any">Both</option>
              </select>
            </label>
            <label className="field">
              Site
              <select className="input" value={l.site ?? ""} onChange={(e) => set({ site: e.target.value || null })}>
                <option value="">None</option>
                {SITES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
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
          <label className="field">
            How to throw it
            <textarea
              className="input"
              rows={5}
              placeholder="Stand in the corner by the box, aim at the top of the antenna, 2 bounces, full charge..."
              value={l.description ?? ""}
              onChange={(e) => set({ description: e.target.value })}
            />
          </label>
          <div className="row">
            <button className="btn" onClick={() => addFiles("image")}>
              <ImagePlus size={15} /> Screenshots
            </button>
            <button className="btn" onClick={() => addFiles("video")}>
              <Video size={15} /> Video clip
            </button>
            <button
              className="btn"
              onClick={() => {
                const url = prompt("YouTube or other link");
                if (!url) return;
                set({ media: [...(l.media ?? []), { kind: youtubeId(url) ? "youtube" : "link", src: url }] });
              }}
            >
              <Link2 size={15} /> Link
            </button>
            {busy && <span className="muted small">{busy}...</span>}
          </div>
          {!!l.media?.length && (
            <div className="col small">
              {l.media.map((m, i) => (
                <div className="row" key={i}>
                  <span className="grow muted">
                    {m.kind}: {m.src.split("/").pop()}
                  </span>
                  <button className="icon-btn" onClick={() => set({ media: l.media!.filter((_, j) => j !== i) })}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="col">
          <div className="row">
            <span className="small muted grow">Click the map to place where you stand and where it lands.</span>
          </div>
          <Tabs
            value={placing}
            onChange={setPlacing}
            options={[
              { id: "from", label: "Stand here" },
              { id: "to", label: "Lands here" },
            ]}
          />
          <div style={{ height: 420, display: "flex", borderRadius: 8, overflow: "hidden", background: "#0b0d11" }}>
            <MapCanvas
              image={map?.minimap}
              callouts={map?.callouts}
              showCallouts
              cursor="crosshair"
              onDown={(p) => {
                if (placing === "from") {
                  set({ from_x: p.x, from_y: p.y });
                  if (l.to_x == null) setPlacing("to");
                } else set({ to_x: p.x, to_y: p.y });
              }}
            >
              {l.from_x != null && l.to_x != null && (
                <line x1={l.from_x} y1={l.from_y!} x2={l.to_x} y2={l.to_y!} stroke="#f5b942" strokeWidth={3} strokeDasharray="8 6" />
              )}
              {l.from_x != null && <circle cx={l.from_x} cy={l.from_y!} r={9} fill="#f5b942" />}
              {l.to_x != null && <circle cx={l.to_x} cy={l.to_y!} r={11} fill="#ff4655" />}
            </MapCanvas>
          </div>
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

