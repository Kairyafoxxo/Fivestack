import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, Circle, Copy, Eraser, MousePointer2, Pen, Plus, Redo2, RotateCw, Trash2, Type, Undo2, Bomb, Tag,
} from "lucide-react";
import Board, { uid, type BoardObj, type Side, type Tool } from "../components/Board";
import FolderTree, { type FolderRow, type FolderSel } from "../components/FolderTree";
import { NeedsAccount, Topbar } from "../components/ui";
import { sb } from "../lib/supabase";
import { displayName, inSpace, useApp } from "../lib/store";
import { SLOT_KEYS } from "../lib/valorant";

interface Step {
  id: string;
  name: string;
  note: string;
  objects: BoardObj[];
}

interface PlanRow {
  id: string;
  title: string;
  map: string;
  side: Side;
  folder_id: string | null;
  team_id: string | null;
  owner_id: string;
  updated_by: string | null;
  updated_at: string;
  data: { steps: Step[] };
}

const COLORS = ["#ff4655", "#2fd5b0", "#f5b942", "#ffffff", "#7aa2ff", "#c77dff"];

export default function Planner() {
  const { session, space } = useApp();
  const [folder, setFolder] = useState<FolderSel>("all");
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const c = sb();
    if (!c || !session) return;
    let q = inSpace(c.from("plans").select("id,title,map,side,folder_id,team_id,owner_id,updated_by,updated_at"), space, session.user.id);
    if (folder === null) q = q.is("folder_id", null);
    else if (folder !== "all") q = q.eq("folder_id", folder);
    const { data } = await q.order("updated_at", { ascending: false });
    setPlans((data ?? []) as PlanRow[]);
  }, [session, space, folder]);

  useEffect(() => {
    load();
  }, [load]);

  if (!session) return (<><Topbar title="Strat planner" /><div className="page"><NeedsAccount what="the strat planner" /></div></>);
  if (openId) return <PlanEditor id={openId} folders={folders} onClose={() => (setOpenId(null), load())} />;

  return (
    <>
      <Topbar title="Strat planner">
        <NewPlanButton folder={typeof folder === "string" && folder !== "all" ? folder : null} onCreated={setOpenId} />
      </Topbar>
      <div className="page" style={{ display: "grid", gridTemplateColumns: "230px 1fr", gap: 18 }}>
        <FolderTree kind="plan" value={folder} onChange={setFolder} onFolders={setFolders} />
        <PlanGrid plans={plans} onOpen={setOpenId} onChanged={load} />
      </div>
    </>
  );
}

function PlanGrid({ plans, onOpen, onChanged }: { plans: PlanRow[]; onOpen: (id: string) => void; onChanged: () => void }) {
  const { maps, profiles } = useApp();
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
                    if (!confirm(`Delete "${p.title}"?`)) return;
                    await sb()!.from("plans").delete().eq("id", p.id);
                    onChanged();
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <span className="small muted">
                {p.map} · {p.side === "atk" ? "Attack" : "Defense"} · edited by {displayName(profiles, p.updated_by)}{" "}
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
        const title = prompt("Plan name (e.g. 'A split default')");
        if (!title?.trim()) return;
        const map = maps[0]?.name ?? "Ascent";
        const data = { steps: [{ id: uid(), name: "Setup", note: "", objects: [] }] };
        const { data: row, error } = await sb()!
          .from("plans")
          .insert({ title: title.trim(), map, side: "atk", folder_id: folder, team_id: space, data })
          .select("id")
          .single();
        if (error) return showToast(error.message);
        onCreated(row.id);
      }}
    >
      <Plus size={16} /> New plan
    </button>
  );
}

function PlanEditor({ id, folders, onClose }: { id: string; folders: FolderRow[]; onClose: () => void }) {
  const { session, maps, agents, profiles, showToast } = useApp();
  const me = session!.user.id;
  const [plan, setPlan] = useState<PlanRow | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(COLORS[0]);
  const [paletteSide, setPaletteSide] = useState<Side>("atk");
  const [agentSel, setAgentSel] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [callouts, setCallouts] = useState(true);
  const [saving, setSaving] = useState<"saved" | "saving" | "dirty">("saved");
  const history = useRef<{ past: Step[][]; future: Step[][] }>({ past: [], future: [] });
  const saveTimer = useRef<number | undefined>(undefined);
  const lastLocalEdit = useRef(0);

  useEffect(() => {
    sb()!
      .from("plans")
      .select("*")
      .eq("id", id)
      .single()
      .then(({ data }) => data && setPlan(data as PlanRow));
    // Live updates from teammates editing the same plan.
    const ch = sb()!
      .channel(`plan-${id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "plans", filter: `id=eq.${id}` }, (payload) => {
        const row = payload.new as PlanRow;
        if (row.updated_by === me && Date.now() - lastLocalEdit.current < 5000) return;
        if (Date.now() - lastLocalEdit.current < 1200) return; // don't yank the board mid-edit
        setPlan(row);
      })
      .subscribe();
    return () => {
      sb()!.removeChannel(ch);
    };
  }, [id, me]);

  const save = useCallback(
    (next: PlanRow) => {
      setSaving("dirty");
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        setSaving("saving");
        const { error } = await sb()!
          .from("plans")
          .update({
            title: next.title,
            map: next.map,
            side: next.side,
            folder_id: next.folder_id,
            data: next.data,
            updated_by: me,
            updated_at: new Date().toISOString(),
          })
          .eq("id", next.id);
        if (error) showToast(error.message);
        setSaving("saved");
      }, 700);
    },
    [me, showToast],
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
      if (e.ctrlKey && e.key.toLowerCase() === "z") (e.shiftKey ? redo : undo)();
      else if (e.ctrlKey && e.key.toLowerCase() === "y") redo();
      else if (!e.ctrlKey) {
        const map: Record<string, Tool> = { v: "select", p: "pen", a: "arrow", c: "circle", t: "text", e: "erase", s: "spike" };
        const t = map[e.key.toLowerCase()];
        if (t) setTool(t);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const map = useMemo(() => maps.find((m) => m.name === plan?.map), [maps, plan?.map]);
  const agent = agents.find((a) => a.uuid === agentSel);

  if (!plan) return <div className="page">Loading plan...</div>;
  const steps = plan.data.steps.length ? plan.data.steps : [{ id: uid(), name: "Setup", note: "", objects: [] }];
  const step = steps[Math.min(stepIdx, steps.length - 1)];
  const setObjects = (objs: BoardObj[]) => setSteps(steps.map((s) => (s.id === step.id ? { ...s, objects: objs } : s)));

  const drag = (data: object) => (e: React.DragEvent) => e.dataTransfer.setData("text/plain", JSON.stringify(data));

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
            <button className={paletteSide === "atk" ? "active" : ""} onClick={() => setPaletteSide("atk")}>
              Attackers
            </button>
            <button className={paletteSide === "def" ? "active" : ""} onClick={() => setPaletteSide("def")}>
              Defenders
            </button>
          </div>
          <span className="small muted">Drag an agent onto the map, or pick one to see its utility.</span>
          <div className="agent-grid">
            {agents.map((a) => (
              <img
                key={a.uuid}
                src={a.icon}
                title={a.name}
                draggable
                className={agentSel === a.uuid ? "sel" : ""}
                onClick={() => setAgentSel(a.uuid)}
                onDragStart={drag({ type: "agent", agent: a.uuid, side: paletteSide })}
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
                    title={`${ab.name} (drag onto map)`}
                    draggable
                    onDragStart={drag({ type: "ability", agent: agent.uuid, slot: ab.slot, side: paletteSide })}
                  >
                    <img src={ab.icon} />
                    <span>{SLOT_KEYS[ab.slot] ?? ""}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="board-stage">
          <div className="board-toolbar">
            {tools.map((t) => (
              <button key={t.id} className={"icon-btn" + (tool === t.id ? " active" : "")} title={t.label} onClick={() => setTool(t.id)}>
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
            <button className="btn small danger" onClick={() => confirm("Clear this step?") && setObjects([])}>
              Clear step
            </button>
            <span className="small muted" style={{ minWidth: 60, textAlign: "right" }}>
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
          />
          <div className="steps">
            {steps.map((s, i) => (
              <div
                key={s.id}
                className={"step" + (s.id === step.id ? " active" : "")}
                onClick={() => setStepIdx(i)}
                onDoubleClick={() => {
                  const name = prompt("Step name", s.name);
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
                onClick={() => {
                  if (!confirm(`Delete step "${step.name}"?`)) return;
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
            Last edit by {displayName(profiles, plan.updated_by)}. Changes sync live to everyone in the team.
          </span>
          <span className="small muted">
            Scroll to zoom, right-drag to pan. Double-click a step to rename it.
          </span>
        </div>
      </div>
    </div>
  );
}
