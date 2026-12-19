import { useRef, useState } from "react";
import { formatTime } from "../lib/native";

/**
 * Seek bar: click or drag to scrub (the video follows while you drag), hover
 * shows the time under the cursor. Shows note marks, VOD moment markers and an
 * optional in/out selection for cutting.
 */
export default function Timeline({
  time,
  duration,
  onSeek,
  notes = [],
  markers = [],
  range,
  onScrub,
}: {
  time: number;
  duration: number;
  onSeek: (t: number) => void;
  notes?: { t: number; title?: string }[];
  markers?: number[];
  range?: { start: number; end: number } | null;
  onScrub?: (scrubbing: boolean) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const d = duration || 1;
  const at = (clientX: number) => {
    const r = el.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (duration || 0);
  };
  const pct = (t: number) => `${(Math.min(Math.max(t, 0), d) / d) * 100}%`;
  const shown = drag ?? time;
  return (
    <div
      ref={el}
      className="timeline2"
      onPointerDown={(e) => {
        if (e.button !== 0 || !duration) return;
        el.current!.setPointerCapture(e.pointerId);
        const t = at(e.clientX);
        setDrag(t);
        onScrub?.(true);
        onSeek(t);
      }}
      onPointerMove={(e) => {
        const t = at(e.clientX);
        setHover(t);
        if (drag != null) {
          setDrag(t);
          onSeek(t);
        }
      }}
      onPointerUp={() => {
        if (drag != null) onScrub?.(false);
        setDrag(null);
      }}
      onPointerLeave={() => setHover(null)}
    >
      <div className="track">
        <div className="fill" style={{ width: pct(shown) }} />
        {hover != null && <div className="ghost" style={{ width: pct(hover) }} />}
        {range && range.end > range.start && (
          <div className="range" style={{ left: pct(range.start), width: `${((range.end - range.start) / d) * 100}%` }} />
        )}
      </div>
      {notes.map((n, i) => (
        <div key={"n" + i} className="mark note" style={{ left: pct(n.t) }} title={`${formatTime(n.t)} ${n.title ?? ""}`} />
      ))}
      {markers.map((m, i) => (
        <div key={"m" + i} className="mark moment" style={{ left: pct(m) }} title={`Marked moment ${formatTime(m)}`} />
      ))}
      <div className="knob" style={{ left: pct(shown) }} />
      {hover != null && (
        <div className="hover-time" style={{ left: pct(hover) }}>
          {formatTime(hover)}
        </div>
      )}
    </div>
  );
}
