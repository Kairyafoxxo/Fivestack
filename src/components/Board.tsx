import { askText } from "./dialogs";
import { useEffect, useRef, useState } from "react";
import MapCanvas, { type Pt } from "./MapCanvas";
import LineupPins from "./LineupPins";
import type { Agent, ValMap } from "../lib/valorant";

export type Side = "atk" | "def";

export type BoardObj =
  | { id: string; kind: "agent"; x: number; y: number; agent: string; side: Side }
  | { id: string; kind: "ability"; x: number; y: number; agent: string; slot: string; side: Side; r?: number }
  | { id: string; kind: "pen"; points: number[]; color: string; w: number }
  | { id: string; kind: "arrow"; x1: number; y1: number; x2: number; y2: number; color: string }
  | { id: string; kind: "circle"; x: number; y: number; r: number; color: string }
  | { id: string; kind: "text"; x: number; y: number; text: string; color: string }
  | { id: string; kind: "spike"; x: number; y: number }
  /** A saved lineup placed on the board: where you stand -> where it lands. */
  | {
      id: string;
      kind: "lineup";
      lineup: string;
      title: string;
      agent: string;
      slot: string;
      fx: number;
      fy: number;
      tx: number;
      ty: number;
    };

export type Tool = "select" | "pen" | "arrow" | "circle" | "text" | "erase" | "spike";

export const uid = () => Math.random().toString(36).slice(2, 10);

interface Props {
  map?: ValMap;
  agents: Agent[];
  objects: BoardObj[];
  onChange?: (objs: BoardObj[]) => void;
  tool: Tool;
  color: string;
  flipped?: boolean;
  showCallouts?: boolean;
  readOnly?: boolean;
  /** Palette item armed for click-to-place (same shape as drop data). */
  stamp?: { type: "agent" | "ability" | "lineup"; agent: string; slot?: string; side: Side; lineup?: string } | null;
  onStamped?: () => void;
  /** Turn a lineup id into board coordinates (from the team's lineups). */
  resolveLineup?: (id: string) => Omit<Extract<BoardObj, { kind: "lineup" }>, "id" | "kind"> | null;
  selected?: string | null;
  onSelect?: (id: string | null) => void;
}

const SPIKE =
  "M0,-14 L10,-4 L6,14 L-6,14 L-10,-4 Z"; // simple spike glyph

function hitTest(o: BoardObj, p: Pt, k = 1): boolean {
  const near = (x: number, y: number, r: number) => (x - p.x) ** 2 + (y - p.y) ** 2 < r * r;
  switch (o.kind) {
    case "lineup": {
      // Pins are drawn at a fixed screen size: dot at the spot, icon above it.
      const r = 16 / k;
      const o29 = 29 / k; // icon offset (above, or below when the map is flipped)
      return [o.fx, o.tx].some((x, i) => {
        const y = i ? o.ty : o.fy;
        return near(x, y, r) || near(x, y - o29, r) || near(x, y + o29, r);
      });
    }
    case "agent":
    case "ability":
    case "spike":
      return near(o.x, o.y, 18);
    case "text":
      return near(o.x, o.y, 24);
    case "circle":
      return near(o.x, o.y, o.r);
    case "arrow": {
      const { x1, y1, x2, y2 } = o;
      const l = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / l));
      return near(x1 + t * (x2 - x1), y1 + t * (y2 - y1), 10);
    }
    case "pen":
      for (let i = 0; i < o.points.length; i += 2) if (near(o.points[i], o.points[i + 1], 10)) return true;
      return false;
  }
}

function move(o: BoardObj, dx: number, dy: number): BoardObj {
  switch (o.kind) {
    case "pen":
      return { ...o, points: o.points.map((v, i) => (i % 2 ? v + dy : v + dx)) };
    case "arrow":
      return { ...o, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy };
    case "lineup":
      return { ...o, fx: o.fx + dx, fy: o.fy + dy, tx: o.tx + dx, ty: o.ty + dy };
    default:
      return { ...o, x: o.x + dx, y: o.y + dy };
  }
}

export default function Board(p: Props) {
  const [draft, setDraft] = useState<BoardObj | null>(null);
  const drag = useRef<{ id: string; last: Pt } | null>(null);
  // While moving or erasing, edits live here and are committed once on release,
  // so one drag is one undo step and one save.
  const [live, setLive] = useState<BoardObj[] | null>(null);
  const [selectedLocal, setSelectedLocal] = useState<string | null>(null);
  const selected = p.selected !== undefined ? p.selected : selectedLocal;
  const setSelected = (id: string | null) => (p.onSelect ? p.onSelect(id) : setSelectedLocal(id));
  const kRef = useRef(1);
  const objs = live ?? p.objects;
  const agentById = (id: string) => p.agents.find((a) => a.uuid === id);
  const upright = (x: number, y: number) => (p.flipped ? `rotate(180 ${x} ${y})` : undefined);

  const commit = (next: BoardObj[]) => p.onChange?.(next);

  // Delete / Backspace removes the selected piece.
  const objsRef = useRef(objs);
  objsRef.current = objs;
  useEffect(() => {
    if (p.readOnly) return;
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, .modal")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        commit(objsRef.current.filter((o) => o.id !== selected));
        setSelected(null);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  useEffect(() => setSelected(null), [p.tool]);

  const down = (pt: Pt) => {
    if (p.readOnly) return;
    if (p.stamp) {
      drop(JSON.stringify(p.stamp), pt);
      p.onStamped?.();
      return;
    }
    if (p.readOnly) return;
    switch (p.tool) {
      case "select": {
        const hit = [...objs].reverse().find((o) => hitTest(o, pt, kRef.current));
        setSelected(hit?.id ?? null);
        if (hit) {
          drag.current = { id: hit.id, last: pt };
          setLive(objs);
        }
        break;
      }
      case "erase": {
        const hit = [...objs].reverse().find((o) => hitTest(o, pt, kRef.current));
        setLive(hit ? objs.filter((o) => o.id !== hit.id) : objs);
        drag.current = { id: "__erase", last: pt };
        break;
      }
      case "pen":
        setDraft({ id: uid(), kind: "pen", points: [pt.x, pt.y], color: p.color, w: 4 });
        break;
      case "arrow":
        setDraft({ id: uid(), kind: "arrow", x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color: p.color });
        break;
      case "circle":
        setDraft({ id: uid(), kind: "circle", x: pt.x, y: pt.y, r: 1, color: p.color });
        break;
      case "spike":
        commit([...objs.filter((o) => o.kind !== "spike"), { id: uid(), kind: "spike", x: pt.x, y: pt.y }]);
        break;
      case "text": {
        const color = p.color;
        askText("Add text", { placeholder: "e.g. Smoke here, wait for flash", ok: "Add" }).then(
          (text) => text && commit([...objs, { id: uid(), kind: "text", x: pt.x, y: pt.y, text, color }]),
        );
        break;
      }
    }
  };

  const moveTo = (pt: Pt) => {
    if (drag.current) {
      if (drag.current.id === "__erase") {
        const hit = objs.find((o) => hitTest(o, pt, kRef.current));
        if (hit) setLive(objs.filter((o) => o.id !== hit.id));
        return;
      }
      const { id, last } = drag.current;
      const dx = pt.x - last.x;
      const dy = pt.y - last.y;
      drag.current.last = pt;
      setLive(objs.map((o) => (o.id === id ? move(o, dx, dy) : o)));
      return;
    }
    if (!draft) return;
    if (draft.kind === "pen") setDraft({ ...draft, points: [...draft.points, pt.x, pt.y] });
    if (draft.kind === "arrow") setDraft({ ...draft, x2: pt.x, y2: pt.y });
    if (draft.kind === "circle") setDraft({ ...draft, r: Math.hypot(pt.x - draft.x, pt.y - draft.y) });
  };

  const up = () => {
    if (drag.current) {
      drag.current = null;
      if (live && live !== p.objects) commit(live);
      setLive(null);
    }
    if (draft) {
      const tiny =
        (draft.kind === "arrow" && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 8) ||
        (draft.kind === "circle" && draft.r < 4) ||
        (draft.kind === "pen" && draft.points.length < 6);
      if (!tiny) commit([...objs, draft]);
      setDraft(null);
    }
  };

  const drop = (data: string, pt: Pt) => {
    if (p.readOnly) return;
    try {
      const d = JSON.parse(data);
      if (d.type === "agent") commit([...objs, { id: uid(), kind: "agent", x: pt.x, y: pt.y, agent: d.agent, side: d.side }]);
      if (d.type === "ability")
        commit([...objs, { id: uid(), kind: "ability", x: pt.x, y: pt.y, agent: d.agent, slot: d.slot, side: d.side }]);
      if (d.type === "lineup" && d.lineup) {
        const l = p.resolveLineup?.(d.lineup);
        // Lineups go where they were made (their real spots), wherever it's dropped.
        if (l) commit([...objs.filter((o) => !(o.kind === "lineup" && o.lineup === d.lineup)), { id: uid(), kind: "lineup", ...l }]);
      }
    } catch {
      /* not ours */
    }
  };

  const render = (o: BoardObj, isDraft = false, k = 1) => {
    const op = isDraft ? 0.7 : 1;
    switch (o.kind) {
      case "lineup": {
        const a = agentById(o.agent);
        const ab = a?.abilities.find((x) => x.slot === o.slot);
        return (
          <g key={o.id}>
            <LineupPins
              from={{ x: o.fx, y: o.fy }}
              to={{ x: o.tx, y: o.ty }}
              k={k}
              agentIcon={a?.icon}
              abilityIcon={ab?.icon}
              flipped={p.flipped}
              active={selected === o.id ? "to" : null}
            />
            <title>{o.title}</title>
          </g>
        );
      }
      case "pen": {
        const d = o.points.reduce((s, v, i) => s + (i % 2 ? `,${v}` : `${i ? " L" : "M"}${v}`), "");
        return <path key={o.id} d={d} fill="none" stroke={o.color} strokeWidth={o.w} strokeLinecap="round" strokeLinejoin="round" opacity={op} />;
      }
      case "arrow": {
        const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
        const h = 16;
        const p1 = `${o.x2 - h * Math.cos(a - 0.45)},${o.y2 - h * Math.sin(a - 0.45)}`;
        const p2 = `${o.x2 - h * Math.cos(a + 0.45)},${o.y2 - h * Math.sin(a + 0.45)}`;
        return (
          <g key={o.id} opacity={op}>
            <line x1={o.x1} y1={o.y1} x2={o.x2} y2={o.y2} stroke={o.color} strokeWidth={4} strokeLinecap="round" />
            <polygon points={`${o.x2},${o.y2} ${p1} ${p2}`} fill={o.color} />
          </g>
        );
      }
      case "circle":
        return <circle key={o.id} cx={o.x} cy={o.y} r={o.r} fill={o.color} fillOpacity={0.28} stroke={o.color} strokeWidth={2} opacity={op} />;
      case "text":
        return (
          <text key={o.id} x={o.x} y={o.y} fill={o.color} fontSize={18} fontWeight={700} textAnchor="middle" transform={upright(o.x, o.y)} style={{ paintOrder: "stroke", stroke: "#000", strokeWidth: 4 }}>
            {o.text}
          </text>
        );
      case "spike":
        return (
          <g key={o.id} transform={`translate(${o.x} ${o.y})`}>
            <circle r={16} fill="#000" fillOpacity={0.6} stroke="#ff4655" strokeWidth={2} />
            <path d={SPIKE} fill="#ff4655" transform="scale(0.8)" />
          </g>
        );
      case "agent": {
        const a = agentById(o.agent);
        const c = o.side === "atk" ? "var(--atk)" : "var(--def)";
        return (
          <g key={o.id} transform={upright(o.x, o.y)}>
            <circle cx={o.x} cy={o.y} r={17} fill="#111" stroke={c} strokeWidth={3} />
            {a && <image href={a.icon} x={o.x - 15} y={o.y - 15} width={30} height={30} style={{ clipPath: "circle(50%)" }} />}
          </g>
        );
      }
      case "ability": {
        const a = agentById(o.agent);
        const ab = a?.abilities.find((x) => x.slot === o.slot);
        const c = o.side === "atk" ? "var(--atk)" : "var(--def)";
        return (
          <g key={o.id} transform={upright(o.x, o.y)}>
            <rect x={o.x - 14} y={o.y - 14} width={28} height={28} rx={6} fill="#111" fillOpacity={0.85} stroke={c} strokeWidth={2} />
            {ab && <image href={ab.icon} x={o.x - 11} y={o.y - 11} width={22} height={22} />}
          </g>
        );
      }
    }
  };

  const cursor = p.readOnly ? "default" : p.stamp ? "copy" : p.tool === "select" ? "move" : p.tool === "erase" ? "not-allowed" : "crosshair";

  return (
    <MapCanvas
      image={p.map?.minimap}
      callouts={p.map?.callouts}
      showCallouts={p.showCallouts}
      flipped={p.flipped}
      onDown={down}
      onMove={moveTo}
      onUp={up}
      onDropData={drop}
      cursor={cursor}
    >
      {(k: number) => {
        kRef.current = k;
        const sel = selected && p.tool === "select" ? objs.find((x) => x.id === selected) : null;
        return (
          <>
            {objs.map((o) => render(o, false, k))}
            {sel && "x" in sel && (
              <circle
                cx={sel.x}
                cy={sel.y}
                r={sel.kind === "circle" ? sel.r + 4 : 22}
                fill="none"
                stroke="#fff"
                strokeWidth={1.5}
                strokeDasharray="4 3"
                style={{ pointerEvents: "none" }}
              />
            )}
            {draft && render(draft, true, k)}
          </>
        );
      }}
    </MapCanvas>
  );
}
