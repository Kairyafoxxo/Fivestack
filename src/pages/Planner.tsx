import { startPaletteDrag, justDragged } from "../lib/dnd";
import { ask, askText } from "../components/dialogs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, Circle, Copy, Eraser, MousePointer2, Pen, Plus, Redo2, RotateCw, Trash2, Type, Undo2, Bomb, Tag,
} from "lucide-react";
import Board, { uid, type BoardObj, type Side, type Tool } from "../components/Board";
import FolderTree, { type FolderRow, type FolderSel } from "../components/FolderTree";
import { Topbar } from "../components/ui";
import { db, newId, useCollection, type Rec } from "../lib/db";
import { onEvent } from "../lib/native";
import { displayName, useApp } from "../lib/store";
import { SLOT_KEYS } from "../lib/valorant";
import { youtubeId, type MediaRef } from "../lib/media";
import { openUrl } from "@tauri-apps/plugin-opener";

/** The fields of a saved lineup the planner uses. */
interface SavedLineup {
  title: string;
  map: string;
  agent: string;
  ability: string;
  side: "atk" | "def" | "any";
  site: string | null;
  from_x: number | null;
  from_y: number | null;
  to_x: number | null;
  to_y: number | null;
  description: string;
  media: MediaRef[];
}

interface Step {
  id: string;
  name: string;
  note: string;
  objects: BoardObj[];
}

interface Plan {
  title: string;
  map: string;
  side: Side;
  folder_id: string | null;
  data: { steps: Step[] };
}

type PlanRow = Plan & { id: string; updated_by: string; updated_at: number };

const toRow = (r: Rec<Plan>): PlanRow => ({ ...r.value, id: r.id, updated_by: r.author, updated_at: r.ts });

const COLORS = ["#ff4655", "#2fd5b0", "#f5b942", "#ffffff", "#7aa2ff", "#c77dff"];

export default function Planner() {
  const { space } = useApp();
  const [folder, setFolder] = useState<FolderSel>("all");
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const { rows } = useCollection<Plan>(space, "plan");
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const plans = useMemo(
    () =>
      rows
        .map(toRow)
        .filter((p) =>
          folder === "all" ? true : folder === null ? !p.folder_id || !known.has(p.folder_id) : p.folder_id === folder,
        ),
    [rows, folder, known],
  );

  useEffect(() => setOpenId(null), [space]);

  if (openId) return <PlanEditor id={openId} folders={folders} onClose={() => setOpenId(null)} />;

  return (
    <>
      <Topbar title="Strat planner">
        <NewPlanButton folder={typeof folder === "string" && folder !== "all" ? folder : null} onCreated={setOpenId} />
      </Topbar>
      <div className="page" style={{ display: "grid", gridTemplateColumns: "230px 1fr", gap: 18 }}>
        <FolderTree kind="plan" value={folder} onChange={setFolder} onFolders={setFolders} />
        <PlanGrid plans={plans} onOpen={setOpenId} />
      </div>
    </>
  );
}

function PlanGrid({ plans, onOpen }: { plans: PlanRow[]; onOpen: (id: string) => void }) {
  const { maps, names, me, space } = useApp();
  if (!plans.length)
    return (
      <div className="empty">
        <strong>No plans here yet</strong>
        <span>Make a plan for a site execute, a retake or a full round. Everyone in your team can edit it live.</span>
      </div>
    );
  return (
    <div className="grid">
      {plans.map((p) => {
        const m = maps.find((x) => x.name === p.map);
        return (
          <div className="tile" key={p.id} onClick={() => onOpen(p.id)}>
            <div className="thumb" style={{ backgroundImage: m ? `url(${m.splash})` : undefined }} />
            <div className="meta">
              <div className="row">
                <span className="title grow">{p.title}</span>
                <button
                  className="icon-btn"
                  title="Delete"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!(await ask(`Delete "${p.title}"?`, { message: "It's deleted for the whole team.", ok: "Delete" }))) return;
                    await db.del(space, "plan", p.id);
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <span className="small muted">
                {p.map} · {p.side === "atk" ? "Attack" : "Defense"} · edited by {displayName(names, p.updated_by, me)}{" "}
                {new Date(p.updated_at).toLocaleDateString()}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NewPlanButton({ folder, onCreated }: { folder: string | null; onCreated: (id: string) => void }) {
  const { maps, space, showToast } = useApp();
  return (
    <button
      className="btn primary"
      onClick={async () => {
        const title = await askText("New plan", { label: "Name", placeholder: "e.g. A split default", ok: "Create" });
        if (!title?.trim()) return;
        const map = maps[0]?.name ?? "Ascent";
        const data = { steps: [{ id: uid(), name: "Setup", note: "", objects: [] }] };
        const id = newId();
        try {
          await db.put<Plan>(space, "plan", id, { title: title.trim(), map, side: "atk", folder_id: folder, data });
        } catch (e) {
          return showToast(String(e));
        }
        onCreated(id);
      }}
    >
      <Plus size={16} /> New plan
    </button>
  );
}

function PlanEditor({ id, folders, onClose }: { id: string; folders: FolderRow[]; onClose: () => void }) {
  const { space, me, maps, agents, names, showToast } = useApp();
  const [plan, setPlan] = useState<PlanRow | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(COLORS[0]);
  const [paletteSide, setPaletteSide] = useState<Side>("atk");
  const [agentSel, setAgentSel] = useState<string | null>(null);
  // Click-to-place: an agent places once, an ability stays armed until Esc.
  const [stamp, setStamp] = useState<NonNullable<React.ComponentProps<typeof Board>["stamp"]> | null>(null);
  const [palette, setPalette] = useState<"agents" | "lineups">("agents");
  const [lineupAgent, setLineupAgent] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const { rows: lineupRows } = useCollection<SavedLineup>(space, "lineup");
  const [flipped, setFlipped] = useState(false);
  const [callouts, setCallouts] = useState(true);
  const [saving, setSaving] = useState<"saved" | "saving" | "dirty">("saved");
  const history = useRef<{ past: Step[][]; future: Step[][] }>({ past: [], future: [] });
  const saveTimer = useRef<number | undefined>(undefined);
  const lastLocalEdit = useRef(0);

  useEffect(() => {
    const load = (fromRemote: boolean) =>
      db.list<Plan>(space, "plan").then((rows) => {
        const r = rows.find((x) => x.id === id);
        if (!r) return;
        // Teammate edits arrive live; don't yank the board while you're mid-edit.
        if (fromRemote && (r.author === me || Date.now() - lastLocalEdit.current < 1200)) return;
        setPlan(toRow(r));
      });
    load(false);
    return onEvent<{ team: string; collection: string; id: string }>("db-changed", (c) => {
      if (c.team === space && c.collection === "plan" && c.id === id) load(true);
    });
  }, [id, me, space]);

  const save = useCallback(
    (next: PlanRow) => {
      setSaving("dirty");
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        setSaving("saving");
        const { title, map, side, folder_id, data } = next;
        try {
          await db.put<Plan>(space, "plan", next.id, { title, map, side, folder_id, data });
        } catch (e) {
          showToast(String(e));
        }
        setSaving("saved");
      }, 400);
    },
    [space, showToast],
  );

  const update = (patch: Partial<PlanRow>, recordHistory = false) => {
    if (!plan) return;
    if (recordHistory) {
      history.current.past.push(plan.data.steps);
      if (history.current.past.length > 100) history.current.past.shift();
      history.current.future = [];
    }
    lastLocalEdit.current = Date.now();
    const next = { ...plan, ...patch };
    setPlan(next);
    save(next);
  };

  const setSteps = (steps: Step[], rec = true) => update({ data: { steps } }, rec);

  const undo = () => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev || !plan) return;
    h.future.push(plan.data.steps);
    update({ data: { steps: prev } });
  };
  const redo = () => {
    const h = history.current;
    const nxt = h.future.pop();
    if (!nxt || !plan) return;
    h.past.push(plan.data.steps);
    update({ data: { steps: nxt } });
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName.match(/INPUT|TEXTAREA|SELECT/)) return;
      if (document.querySelector(".modal")) return;
      if (e.key === "Escape" && stamp) return setStamp(null);
      if (e.ctrlKey && e.key.toLowerCase() === "z") (e.shiftKey ? redo : undo)();
      else if (e.ctrlKey && e.key.toLowerCase() === "y") redo();
      else if (!e.ctrlKey) {
        const map: Record<string, Tool> = { v: "select", p: "pen", a: "arrow", c: "circle", t: "text", e: "erase", s: "spike" };
        const t = map[e.key.toLowerCase()];
        if (t) (setTool(t), setStamp(null));
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const map = useMemo(() => maps.find((m) => m.name === plan?.map), [maps, plan?.map]);
  const mapLineups = useMemo(
    () =>
      lineupRows
        .filter((r) => r.value.map === plan?.map && r.value.to_x != null && r.value.from_x != null)
        .filter((r) => !lineupAgent || r.value.agent === lineupAgent)
        .sort((a, b) => a.value.title.localeCompare(b.value.title)),
    [lineupRows, plan?.map, lineupAgent],
  );
  const resolveLineup = (id: string) => {
    const r = lineupRows.find((x) => x.id === id);
    if (!r || r.value.from_x == null || r.value.to_x == null) return null;
    const v = r.value;
    return { lineup: id, title: v.title, agent: v.agent, slot: v.ability, fx: v.from_x!, fy: v.from_y!, tx: v.to_x!, ty: v.to_y! };
  };
  const agent = agents.find((a) => a.uuid === agentSel);

  if (!plan) return <div className="page">Loading plan...</div>;
  const steps = plan.data.steps.length ? plan.data.steps : [{ id: uid(), name: "Setup", note: "", objects: [] }];
  const step = steps[Math.min(stepIdx, steps.length - 1)];
  const setObjects = (objs: BoardObj[]) => setSteps(steps.map((s) => (s.id === step.id ? { ...s, objects: objs } : s)));

  type Stamp = NonNullable<React.ComponentProps<typeof Board>["stamp"]>;
  const sameStamp = (a: Stamp | null, b: Stamp) => !!a && a.type === b.type && a.agent === b.agent && a.slot === b.slot;

  const tools: { id: Tool; icon: typeof Pen; label: string }[] = [
    { id: "select", icon: MousePointer2, label: "Move (V)" },
    { id: "pen", icon: Pen, label: "Draw (P)" },
    { id: "arrow", icon: ArrowUpRight, label: "Arrow (A)" },
    { id: "circle", icon: Circle, label: "Area / smoke (C)" },
    { id: "text", icon: Type, label: "Text (T)" },
    { id: "spike", icon: Bomb, label: "Spike (S)" },
    { id: "erase", icon: Eraser, label: "Erase (E)" },
  ];

  return (
    <div className="page full">
      <div className="board-wrap">
        <div className="board-panel">
          <button className="btn ghost" onClick={onClose}>
            <ArrowLeft size={16} /> All plans
          </button>
          <div className="tabs">
            <button className={palette === "agents" ? "active" : ""} onClick={() => setPalette("agents")}>
              Agents & utility
            </button>
            <button className={palette === "lineups" ? "active" : ""} onClick={() => setPalette("lineups")}>
              Lineups
            </button>
          </div>
          {palette === "lineups" ? (
            <LineupPalette
              rows={mapLineups}
              mapName={plan.map}
              agentFilter={lineupAgent}
              setAgentFilter={setLineupAgent}
              placed={new Set(step.objects.flatMap((o) => (o.kind === "lineup" ? [o.lineup] : [])))}
              onToggle={(id) => {
                const on = step.objects.find((o) => o.kind === "lineup" && o.lineup === id);
                if (on) return setObjects(step.objects.filter((o) => o !== on));
                const l = resolveLineup(id);
                if (l) setObjects([...step.objects, { id: uid(), kind: "lineup", ...l }]);
              }}
            />
          ) : (
          <>
          <div className="tabs">
            <button className={paletteSide === "atk" ? "active" : ""} onClick={() => setPaletteSide("atk")}>
              Attackers
            </button>
            <button className={paletteSide === "def" ? "active" : ""} onClick={() => setPaletteSide("def")}>
              Defenders
            </button>
          </div>
          <span className="small muted">Drag an agent or ability onto the map, or click it and then click the map. Esc stops placing.</span>
          <div className="agent-grid">
            {agents.map((a) => (
              <img
                key={a.uuid}
                src={a.icon}
                title={a.name}
                draggable={false}
                className={agentSel === a.uuid ? "sel" : ""}
                onPointerDown={(e) => startPaletteDrag(e, { type: "agent", agent: a.uuid, side: paletteSide }, a.icon)}
                onClick={() => {
                  if (justDragged()) return setAgentSel(a.uuid);
                  const st: Stamp = { type: "agent", agent: a.uuid, side: paletteSide };
                  setAgentSel(a.uuid);
                  setStamp(sameStamp(stamp, st) ? null : st);
                }}
              />
            ))}
          </div>
          {agent && (
            <div className="col">
              <strong>{agent.name} utility</strong>
              <div className="ability-row">
                {agent.abilities.map((ab) => (
                  <button
                    key={ab.slot}
                    title={`${ab.name}: drag onto the map, or click then click the map`}
                    className={sameStamp(stamp, { type: "ability", agent: agent.uuid, slot: ab.slot, side: paletteSide }) ? "armed" : ""}
                    onPointerDown={(e) => startPaletteDrag(e, { type: "ability", agent: agent.uuid, slot: ab.slot, side: paletteSide }, ab.icon)}
                    onClick={() => {
                      if (justDragged()) return;
                      const st: Stamp = { type: "ability", agent: agent.uuid, slot: ab.slot, side: paletteSide };
                      setStamp(sameStamp(stamp, st) ? null : st);
                    }}
                  >
                    <img src={ab.icon} draggable={false} />
                    <span>{SLOT_KEYS[ab.slot] ?? ""}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          </>
          )}
        </div>

        <div className="board-stage">
          <div className="board-toolbar">
            {tools.map((t) => (
              <button key={t.id} className={"icon-btn" + (tool === t.id && !stamp ? " active" : "")} title={t.label} onClick={() => (setTool(t.id), setStamp(null))}>
                <t.icon size={17} />
              </button>
            ))}
            <div className="swatches" style={{ marginLeft: 8 }}>
              {COLORS.map((c) => (
                <button key={c} style={{ background: c }} className={color === c ? "sel" : ""} onClick={() => setColor(c)} />
              ))}
            </div>
            <div className="grow" />
            <button className="icon-btn" title="Undo (Ctrl+Z)" onClick={undo}>
              <Undo2 size={17} />
            </button>
            <button className="icon-btn" title="Redo (Ctrl+Y)" onClick={redo}>
              <Redo2 size={17} />
            </button>
            <button className={"icon-btn" + (callouts ? " active" : "")} title="Callouts" onClick={() => setCallouts(!callouts)}>
              <Tag size={17} />
            </button>
            <button className={"icon-btn" + (flipped ? " active" : "")} title="Rotate map" onClick={() => setFlipped(!flipped)}>
              <RotateCw size={17} />
            </button>
            <button className="icon-btn" title="Clear this step" onClick={async () => (await ask("Clear this step?", { message: "Everything drawn on this step is removed.", ok: "Clear" })) && setObjects([])}>
              <Trash2 size={17} />
            </button>
            <span className="small muted" style={{ flexShrink: 0, paddingLeft: 4 }}>
              {saving === "saved" ? "Saved" : "Saving..."}
            </span>
          </div>
          <Board
            map={map}
            agents={agents}
            objects={step.objects}
            onChange={setObjects}
            tool={tool}
            color={color}
            flipped={flipped}
            showCallouts={callouts}
            stamp={stamp}
            onStamped={() => stamp?.type === "agent" && setStamp(null)}
            resolveLineup={resolveLineup}
            selected={selected}
            onSelect={setSelected}
          />
          <div className="steps">
            {steps.map((s, i) => (
              <div
                key={s.id}
                className={"step" + (s.id === step.id ? " active" : "")}
                onClick={() => setStepIdx(i)}
                onDoubleClick={async () => {
                  const name = await askText("Rename step", { label: "Name", value: s.name });
                  if (name) setSteps(steps.map((x) => (x.id === s.id ? { ...x, name } : x)));
                }}
              >
                {i + 1}. {s.name}
              </div>
            ))}
            <button
              className="btn small"
              title="New step that starts from this one"
              onClick={() => {
                const copy: Step = { id: uid(), name: `Step ${steps.length + 1}`, note: "", objects: step.objects.map((o) => ({ ...o, id: uid() })) };
                setSteps([...steps, copy]);
                setStepIdx(steps.length);
              }}
            >
              <Copy size={14} /> Next step
            </button>
            <button
              className="btn small"
              onClick={() => {
                setSteps([...steps, { id: uid(), name: `Step ${steps.length + 1}`, note: "", objects: [] }]);
                setStepIdx(steps.length);
              }}
            >
              <Plus size={14} /> Blank step
            </button>
            {steps.length > 1 && (
              <button
                className="btn small danger"
                onClick={async () => {
                  if (!(await ask(`Delete step "${step.name}"?`, { ok: "Delete" }))) return;
                  setSteps(steps.filter((s) => s.id !== step.id));
                  setStepIdx(Math.max(0, stepIdx - 1));
                }}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="board-panel right">
          <SelectionPanel
            obj={step.objects.find((o) => o.id === selected) ?? null}
            lineup={(() => {
              const o = step.objects.find((x) => x.id === selected);
              return o?.kind === "lineup" ? lineupRows.find((r) => r.id === o.lineup)?.value ?? null : null;
            })()}
            onChange={(next) => setObjects(step.objects.map((o) => (o.id === next.id ? next : o)))}
            onDelete={(id) => (setObjects(step.objects.filter((o) => o.id !== id)), setSelected(null))}
            onClose={() => setSelected(null)}
          />
          <label className="field">
            Plan name
            <input className="input" value={plan.title} onChange={(e) => update({ title: e.target.value })} />
          </label>
          <div className="row">
            <label className="field grow">
              Map
              <select className="input" value={plan.map} onChange={(e) => update({ map: e.target.value })}>
                {maps.map((m) => (
                  <option key={m.uuid}>{m.name}</option>
                ))}
              </select>
            </label>
            <label className="field grow">
              Side
              <select className="input" value={plan.side} onChange={(e) => update({ side: e.target.value as Side })}>
                <option value="atk">Attack</option>
                <option value="def">Defense</option>
              </select>
            </label>
          </div>
          <label className="field">
            Folder
            <select className="input" value={plan.folder_id ?? ""} onChange={(e) => update({ folder_id: e.target.value || null })}>
              <option value="">Unfiled</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Notes for "{step.name}"
            <textarea
              className="input"
              rows={8}
              placeholder="Who does what, timings, comms..."
              value={step.note}
              onChange={(e) => setSteps(steps.map((s) => (s.id === step.id ? { ...s, note: e.target.value } : s)), false)}
            />
          </label>
          <span className="small muted">
            Last edit by {displayName(names, plan.updated_by, me)}. Changes sync live to teammates who are online, and to the rest next time you're both on.
          </span>
          <span className="small muted">
            Scroll to zoom, right-drag to pan. Double-click a step to rename it.
          </span>
        </div>
      </div>
    </div>
  );
}

function LineupPalette({
  rows,
  mapName,
  agentFilter,
  setAgentFilter,
  placed,
  onToggle,
}: {
  rows: Rec<SavedLineup>[];
  mapName: string;
  agentFilter: string;
  setAgentFilter: (a: string) => void;
  placed: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { agents } = useApp();
  const usedAgents = agents.filter((a) => rows.some((r) => r.value.agent === a.uuid) || a.uuid === agentFilter);
  return (
    <div className="col" style={{ gap: 8, minHeight: 0 }}>
      <span className="small muted">
        Your team's lineups for {mapName}. Click one to put it on this step (click again to remove). They land on their real spots.
      </span>
      <select className="input" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
        <option value="">All agents</option>
        {usedAgents.map((a) => (
          <option key={a.uuid} value={a.uuid}>
            {a.name}
          </option>
        ))}
      </select>
      <div className="lineup-palette">
        {!rows.length && <span className="small muted">No lineups with stand and land spots on this map yet. Add some in Lineups, or grab a Common lineup.</span>}
        {rows.map((r) => {
          const a = agents.find((x) => x.uuid === r.value.agent);
          const ab = a?.abilities.find((x) => x.slot === r.value.ability);
          const on = placed.has(r.id);
          return (
            <button
              key={r.id}
              className={"lineup-row" + (on ? " on" : "")}
              title={r.value.description || r.value.title}
              onPointerDown={(e) => !on && startPaletteDrag(e, { type: "lineup", lineup: r.id, agent: r.value.agent, side: "atk" }, ab?.icon)}
              onClick={() => !justDragged() && onToggle(r.id)}
            >
              {a && <img src={a.icon} className="ag" draggable={false} />}
              {ab && <img src={ab.icon} className="ab" draggable={false} />}
              <span className="grow">{r.value.title}</span>
              {r.value.site && <span className="small muted">{r.value.site}</span>}
              {on && <span className="pill ok">On</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SelectionPanel({
  obj,
  lineup,
  onChange,
  onDelete,
  onClose,
}: {
  obj: BoardObj | null;
  lineup: SavedLineup | null;
  onChange: (o: BoardObj) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const { agents } = useApp();
  if (!obj) return null;
  const agentOf = (id: string) => agents.find((a) => a.uuid === id);
  let title = "";
  if (obj.kind === "agent") title = agentOf(obj.agent)?.name ?? "Agent";
  else if (obj.kind === "ability") {
    const a = agentOf(obj.agent);
    title = `${a?.name ?? ""} ${a?.abilities.find((x) => x.slot === obj.slot)?.name ?? "utility"}`;
  } else if (obj.kind === "lineup") title = obj.title;
  else title = { pen: "Drawing", arrow: "Arrow", circle: "Area", text: "Text", spike: "Spike" }[obj.kind];
  return (
    <div className="card col" style={{ gap: 8, padding: 10 }}>
      <div className="row">
        <strong className="grow">{title}</strong>
        <button className="icon-btn" title="Deselect" onClick={onClose}>
          ✕
        </button>
      </div>
      {obj.kind === "lineup" && (
        <>
          {lineup ? (
            <>
              {lineup.description && <span className="small" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{lineup.description}</span>}
              {lineup.media
                .filter((m) => m.kind !== "image")
                .map((m, i) => (
                  <button key={i} className="btn small" onClick={() => openUrl(m.src).catch(() => {})}>
                    {youtubeId(m.src) ? "Watch video" : "Open link"}
                  </button>
                ))}
            </>
          ) : (
            <span className="small muted">This lineup was deleted from Lineups. The board keeps its spots.</span>
          )}
        </>
      )}
      {(obj.kind === "agent" || obj.kind === "ability") && (
        <button className="btn small" onClick={() => onChange({ ...obj, side: obj.side === "atk" ? "def" : "atk" })}>
          Switch to {obj.side === "atk" ? "defender" : "attacker"} color
        </button>
      )}
      <button className="btn small danger" onClick={() => onDelete(obj.id)}>
        <Trash2 size={13} /> Remove from board
      </button>
      <span className="small muted">Drag it to move. Delete key removes it.</span>
    </div>
  );
}
