import { useEffect, useRef, useState, type ReactNode, type PointerEvent as RPE, type WheelEvent as RWE } from "react";
import type { Callout } from "../lib/valorant";
import type { DropDetail } from "../lib/dnd";

export interface Pt {
  x: number;
  y: number;
}

interface Props {
  image?: string;
  callouts?: Callout[];
  showCallouts?: boolean;
  /** Rotate the map 180° (e.g. defender view). */
  flipped?: boolean;
  children?: ReactNode;
  onDown?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onMove?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onUp?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onDropData?: (data: string, p: Pt) => void;
  cursor?: string;
  className?: string;
}

/** Minimap in a 1000×1000 board space, with wheel zoom and right/middle-drag pan. */
export default function MapCanvas(p: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ x: 0, y: 0, s: 1000 });
  const pan = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const toBoard = (clientX: number, clientY: number): Pt => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = el.getScreenCTM();
    const r = m ? pt.matrixTransform(m.inverse()) : pt;
    // Undo the flip group transform.
    return p.flipped ? { x: 1000 - r.x, y: 1000 - r.y } : { x: r.x, y: r.y };
  };

  // Drops from the palette (see lib/dnd.ts).
  const onDropRef = useRef(p.onDropData);
  onDropRef.current = p.onDropData;
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<DropDetail>).detail;
      const el = svg.current;
      if (!el || !onDropRef.current) return;
      const r = el.getBoundingClientRect();
      if (d.clientX < r.left || d.clientX > r.right || d.clientY < r.top || d.clientY > r.bottom) return;
      onDropRef.current(d.data, toBoardRef.current(d.clientX, d.clientY));
    };
    window.addEventListener("fs-drop", h);
    return () => window.removeEventListener("fs-drop", h);
  }, []);
  const toBoardRef = useRef(toBoard);
  toBoardRef.current = toBoard;

  const wheel = (e: RWE<SVGSVGElement>) => {
    const f = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const s = Math.min(1400, Math.max(200, view.s * f));
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const c = pt.matrixTransform(el.getScreenCTM()!.inverse());
    const k = s / view.s;
    setView({ x: c.x - (c.x - view.x) * k, y: c.y - (c.y - view.y) * k, s });
  };

  return (
    <svg
      ref={svg}
      className={"board-svg " + (p.className ?? "")}
      viewBox={`${view.x} ${view.y} ${view.s} ${view.s}`}
      style={{ cursor: p.cursor }}
      onWheel={wheel}
      onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => e.altKey && setView({ x: 0, y: 0, s: 1000 })}
      onPointerDown={(e) => {
        if (e.button === 1 || e.button === 2) {
          pan.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
          svg.current?.setPointerCapture?.(e.pointerId);
          return;
        }
        if (e.button !== 0) return;
        // Keep receiving moves/up while drawing even if the pointer leaves the map.
        svg.current?.setPointerCapture?.(e.pointerId);
        p.onDown?.(toBoard(e.clientX, e.clientY), e);
      }}
      onPointerMove={(e) => {
        if (pan.current) {
          const el = svg.current!;
          const scale = view.s / Math.min(el.clientWidth, el.clientHeight);
          setView({
            ...view,
            x: pan.current.vx - (e.clientX - pan.current.x) * scale,
            y: pan.current.vy - (e.clientY - pan.current.y) * scale,
          });
          return;
        }
        p.onMove?.(toBoard(e.clientX, e.clientY), e);
      }}
      onPointerUp={(e) => {
        if (pan.current) {
          pan.current = null;
          return;
        }
        p.onUp?.(toBoard(e.clientX, e.clientY), e);
      }}
    >
      <g transform={p.flipped ? "rotate(180 500 500)" : undefined}>
        {p.image && <image href={p.image} x={0} y={0} width={1000} height={1000} style={{ pointerEvents: "none" }} />}
        {p.showCallouts &&
          p.callouts?.map((c, i) => (
            <text
              key={i}
              x={c.x}
              y={c.y}
              textAnchor="middle"
              fontSize={11}
              fill="#fff"
              opacity={0.55}
              transform={p.flipped ? `rotate(180 ${c.x} ${c.y})` : undefined}
              style={{ pointerEvents: "none", paintOrder: "stroke", stroke: "#000", strokeWidth: 3 }}
            >
              {c.name}
            </text>
          ))}
        {p.children}
      </g>
    </svg>
  );
}
