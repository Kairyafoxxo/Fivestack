import type { Pt } from "./MapCanvas";

/**
 * Stand spot and landing spot for a lineup, drawn as map pins: a precise dot
 * marks the exact spot and the icon floats above it, so the icon never hides
 * where you actually placed it. Sizes are divided by the zoom factor k so the
 * pins stay the same size on screen at any zoom.
 */
export default function LineupPins({
  from,
  to,
  k,
  agentIcon,
  abilityIcon,
  active,
  flipped,
}: {
  from: Pt | null;
  to: Pt | null;
  k: number;
  agentIcon?: string;
  abilityIcon?: string;
  active?: "from" | "to" | null;
  flipped?: boolean;
}) {
  const u = 1 / k;
  const up = (p: Pt) => (flipped ? `rotate(180 ${p.x} ${p.y})` : undefined);
  const pin = (p: Pt, icon: string | undefined, color: string, square: boolean, on: boolean) => (
    <g transform={up(p)} style={{ pointerEvents: "none" }}>
      <line x1={p.x} y1={p.y} x2={p.x} y2={p.y - 16 * u} stroke={color} strokeWidth={2 * u} />
      {square ? (
        <rect x={p.x - 13 * u} y={p.y - 42 * u} width={26 * u} height={26 * u} rx={6 * u} fill="#111" stroke={color} strokeWidth={(on ? 3 : 2) * u} />
      ) : (
        <circle cx={p.x} cy={p.y - 29 * u} r={13 * u} fill="#111" stroke={color} strokeWidth={(on ? 3 : 2) * u} />
      )}
      {icon && (
        <image
          href={icon}
          x={p.x - 10 * u}
          y={p.y - 39 * u}
          width={20 * u}
          height={20 * u}
          style={square ? undefined : { clipPath: "circle(50%)" }}
        />
      )}
      <circle cx={p.x} cy={p.y} r={4.5 * u} fill={color} stroke="#000" strokeWidth={1.5 * u} />
      {on && <circle cx={p.x} cy={p.y} r={9 * u} fill="none" stroke={color} strokeWidth={1.2 * u} strokeDasharray={`${3 * u} ${2 * u}`} />}
    </g>
  );
  let arrow = null;
  if (from && to) {
    const a = Math.atan2(to.y - from.y, to.x - from.x);
    const back = 8 * u; // stop the line just short of the landing dot
    const ex = to.x - back * Math.cos(a);
    const ey = to.y - back * Math.sin(a);
    const h = 9 * u;
    const p1 = `${ex - h * Math.cos(a - 0.5)},${ey - h * Math.sin(a - 0.5)}`;
    const p2 = `${ex - h * Math.cos(a + 0.5)},${ey - h * Math.sin(a + 0.5)}`;
    arrow = (
      <g style={{ pointerEvents: "none" }}>
        <line x1={from.x} y1={from.y} x2={ex} y2={ey} stroke="#f5b942" strokeWidth={2.2 * u} strokeDasharray={`${7 * u} ${5 * u}`} />
        <polygon points={`${ex},${ey} ${p1} ${p2}`} fill="#f5b942" />
      </g>
    );
  }
  return (
    <>
      {arrow}
      {from && pin(from, agentIcon, "#f5b942", false, active === "from")}
      {to && pin(to, abilityIcon, "#ff4655", true, active === "to")}
    </>
  );
}

/** Nearest named callout to a point, e.g. "A Main". */
export function nearestCallout(callouts: { name: string; region: string; x: number; y: number }[] | undefined, p: Pt | null) {
  if (!callouts?.length || !p) return null;
  let best = callouts[0];
  let d = Infinity;
  for (const c of callouts) {
    const dd = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
    if (dd < d) (d = dd), (best = c);
  }
  return best;
}
