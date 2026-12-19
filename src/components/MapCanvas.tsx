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
  /** Content in board space. A function gets k = screen pixels per board unit,
   *  so markers can keep the same size on screen at any zoom (size_px / k). */
  children?: ReactNode | ((k: number) => ReactNode);
  /** Filled with zoom controls for buttons outside the map. */
  api?: React.MutableRefObject<MapApi | null>;
  onDown?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onMove?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onUp?: (p: Pt, e: RPE<SVGSVGElement>) => void;
  onDropData?: (data: string, p: Pt) => void;
  cursor?: string;
  className?: string;
}

export interface MapApi {
  zoom: (factor: number) => void;
  fit: () => void;
  /** Center on a point at a zoom level (k = 1 is the whole map). */
  focus: (p: Pt, k: number) => void;
  k: number;
}

const MIN_S = 70; // ~14x zoom, enough to place a spot to the pixel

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
    const s = Math.min(1400, Math.max(MIN_S, view.s * f));
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const c = pt.matrixTransform(el.getScreenCTM()!.inverse());
    const k = s / view.s;
    setView({ x: c.x - (c.x - view.x) * k, y: c.y - (c.y - view.y) * k, s });
  };

  // Screen pixels per board unit, from the element size and zoom.
  const [px, setPx] = useState(600);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx(Math.min(el.clientWidth, el.clientHeight) || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const k = px / view.s;
  const zoomK = 1000 / view.s;
  if (p.api) {
    const zoomAround = (f: number) => {
      const s = Math.min(1400, Math.max(MIN_S, view.s * f));
      const cx = view.x + view.s / 2;
      const cy = view.y + view.s / 2;
      setView({ x: cx - s / 2, y: cy - s / 2, s });
    };
    p.api.current = {
      k,
      zoom: zoomAround,
      fit: () => setView({ x: 0, y: 0, s: 1000 }),
      focus: (pt, kk) => {
        const s = Math.min(1400, Math.max(MIN_S, 1000 / kk));
        const q = p.flipped ? { x: 1000 - pt.x, y: 1000 - pt.y } : pt;
        setView({ x: q.x - s / 2, y: q.y - s / 2, s });
      },
    };
  }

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
              fontSize={Math.min(11 / Math.sqrt(zoomK), 11 / k)}
              fill="#fff"
              opacity={0.55}
              transform={p.flipped ? `rotate(180 ${c.x} ${c.y})` : undefined}
              style={{ pointerEvents: "none", paintOrder: "stroke", stroke: "#000", strokeWidth: Math.min(3 / Math.sqrt(zoomK), 3 / k) }}
            >
              {c.name}
            </text>
          ))}
        {typeof p.children === "function" ? p.children(k) : p.children}
      </g>
    </svg>
  );
}
