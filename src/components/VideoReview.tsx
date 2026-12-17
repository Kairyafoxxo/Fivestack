import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Pen, Play, Send, Trash2, X } from "lucide-react";
import { sb } from "../lib/supabase";
import { displayName, useApp } from "../lib/store";
import { formatTime } from "../lib/native";
import { youtubeId } from "../lib/media";

type Stroke = { color: string; points: number[] }; // normalized 0..1

export interface Note {
  id: string;
  t: number;
  body: string;
  drawing: Stroke[] | null;
  author_id?: string;
  created_at?: string;
}

/** Where notes live: a shared review in Supabase, or local-only (per file). */
export type NoteTarget = { kind: "remote"; targetKind: "vod" | "clip"; targetId: string; teamId: string | null } | { kind: "local"; key: string };

interface Player {
  time: number;
  duration: number;
  playing: boolean;
  seek: (t: number) => void;
  toggle: () => void;
  pause: () => void;
  setRate: (r: number) => void;
}

function useLocalNotes(key: string) {
  const k = `fs.notes.${key}`;
  const read = useCallback((): Note[] => JSON.parse(localStorage.getItem(k) || "[]"), [k]);
  const write = (n: Note[]) => localStorage.setItem(k, JSON.stringify(n));
  return { read, write };
}

export default function VideoReview({ src, target }: { src: string; target: NoteTarget }) {
  const { session, profiles, showToast } = useApp();
  const [notes, setNotes] = useState<Note[]>([]);
  const [text, setText] = useState("");
  const [drawing, setDrawing] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [shown, setShown] = useState<Stroke[] | null>(null);
  const [rate, setRateState] = useState(1);
  const local = useLocalNotes(target.kind === "local" ? target.key : "_");
  const yt = youtubeId(src);

  // ---- player abstraction
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState({ time: 0, duration: 0, playing: false });

  useEffect(() => {
    if (!yt) return;
    const onMsg = (e: MessageEvent) => {
      if (!String(e.origin).includes("youtube")) return;
      try {
        const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        const info = d?.info;
        if (info && typeof info === "object")
          setState((s) => ({
            time: info.currentTime ?? s.time,
            duration: info.duration ?? s.duration,
            playing: info.playerState != null ? info.playerState === 1 : s.playing,
          }));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [yt]);

  const ytCmd = (func: string, args: unknown[] = []) =>
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), "*");

  const player: Player = yt
    ? {
        ...state,
        seek: (t) => ytCmd("seekTo", [t, true]),
        toggle: () => ytCmd(state.playing ? "pauseVideo" : "playVideo"),
        pause: () => ytCmd("pauseVideo"),
        setRate: (r) => ytCmd("setPlaybackRate", [r]),
      }
    : {
        ...state,
        seek: (t) => video.current && (video.current.currentTime = t),
        toggle: () => (video.current?.paused ? video.current.play() : video.current?.pause()),
        pause: () => video.current?.pause(),
        setRate: (r) => video.current && (video.current.playbackRate = r),
      };

  // ---- notes storage
  const loadNotes = useCallback(async () => {
    if (target.kind === "local") return setNotes(local.read());
    const { data } = await sb()!
      .from("notes")
      .select("*")
      .eq("target_kind", target.targetKind)
      .eq("target_id", target.targetId)
      .order("t");
    setNotes((data ?? []) as Note[]);
  }, [target, local]);

  useEffect(() => {
    loadNotes();
    if (target.kind !== "remote") return;
    const c = sb()!;
    const ch = c
      .channel(`notes-${target.targetId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notes", filter: `target_id=eq.${target.targetId}` }, () => loadNotes())
      .subscribe();
    return () => {
      c.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.kind === "remote" ? target.targetId : target.kind === "local" ? target.key : ""]);

  const addNote = async () => {
    if (!text.trim() && !strokes.length) return;
    const n: Note = { id: crypto.randomUUID(), t: player.time, body: text.trim(), drawing: strokes.length ? strokes : null };
    if (target.kind === "local") {
      const all = [...local.read(), n].sort((a, b) => a.t - b.t);
      local.write(all);
      setNotes(all);
    } else {
      const { error } = await sb()!.from("notes").insert({
        target_kind: target.targetKind,
        target_id: target.targetId,
        team_id: target.teamId,
        t: n.t,
        body: n.body,
        drawing: n.drawing,
      });
      if (error) return showToast(error.message);
      loadNotes();
    }
    setText("");
    setStrokes([]);
    setDrawing(false);
  };

  const removeNote = async (n: Note) => {
    if (target.kind === "local") {
      const all = local.read().filter((x) => x.id !== n.id);
      local.write(all);
      setNotes(all);
    } else {
      await sb()!.from("notes").delete().eq("id", n.id);
      loadNotes();
    }
  };

  // ---- keyboard: space play/pause, arrows seek, , . frame step
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName.match(/INPUT|TEXTAREA|SELECT/)) return;
      if (e.key === " ") (e.preventDefault(), player.toggle());
      if (e.key === "ArrowLeft") player.seek(Math.max(0, player.time - 5));
      if (e.key === "ArrowRight") player.seek(player.time + 5);
      if (e.key === ",") (player.pause(), player.seek(Math.max(0, player.time - 1 / 60)));
      if (e.key === ".") (player.pause(), player.seek(player.time + 1 / 60));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // ---- drawing overlay
  const draw = useRef<SVGSVGElement>(null);
  const cur = useRef<Stroke | null>(null);
  const norm = (e: React.PointerEvent) => {
    const r = draw.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const visible = drawing ? strokes : shown;
  const path = (s: Stroke) => s.points.reduce((acc, v, i) => acc + (i % 2 ? `,${v * 1000}` : `${i ? " L" : "M"}${v * 1000}`), "");

  return (
    <div className="review">
      <div className="col">
        <div className="video-box">
          {yt ? (
            <iframe
              ref={frame}
              src={`https://www.youtube-nocookie.com/embed/${yt}?enablejsapi=1&rel=0`}
              allow="autoplay; fullscreen"
              onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1 }), "*")}
            />
          ) : (
            <video
              ref={video}
              src={src}
              onClick={() => !drawing && player.toggle()}
              onTimeUpdate={(e) => setState((s) => ({ ...s, time: e.currentTarget.currentTime }))}
              onLoadedMetadata={(e) => setState((s) => ({ ...s, duration: e.currentTarget.duration }))}
              onPlay={() => (setState((s) => ({ ...s, playing: true })), setShown(null))}
              onPause={() => setState((s) => ({ ...s, playing: false }))}
            />
          )}
          {(drawing || shown) && (
            <svg
              ref={draw}
              className="draw"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              style={{ pointerEvents: drawing ? "auto" : "none", cursor: "crosshair" }}
              onPointerDown={(e) => {
                cur.current = { color: "#ff4655", points: norm(e) };
                setStrokes([...strokes, cur.current]);
              }}
              onPointerMove={(e) => {
                if (!cur.current) return;
                cur.current.points.push(...norm(e));
                setStrokes((s) => [...s.slice(0, -1), { ...cur.current! }]);
              }}
              onPointerUp={() => (cur.current = null)}
            >
              {visible?.map((s, i) => (
                <path key={i} d={path(s)} fill="none" stroke={s.color} strokeWidth={4} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
              ))}
            </svg>
          )}
        </div>
        <div
          className="timeline"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            player.seek(((e.clientX - r.left) / r.width) * (player.duration || 0));
          }}
        >
          <div className="fill" style={{ width: `${(player.time / (player.duration || 1)) * 100}%` }} />
          {notes.map((n) => (
            <div key={n.id} className="mark" style={{ left: `${(n.t / (player.duration || 1)) * 100}%` }} title={n.body} />
          ))}
        </div>
        <div className="row">
          <button className="btn" onClick={player.toggle}>
            {player.playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
            {formatTime(player.time)} / {formatTime(player.duration)}
          </span>
          <select
            className="input"
            style={{ width: 80 }}
            value={rate}
            onChange={(e) => {
              const r = Number(e.target.value);
              setRateState(r);
              player.setRate(r);
            }}
          >
            {[0.25, 0.5, 0.75, 1, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
          <span className="small muted grow">Space play/pause · ←/→ 5s · , . frame step</span>
        </div>
      </div>
      <div className="col" style={{ minHeight: 0 }}>
        <strong>Notes {target.kind === "local" && <span className="small muted">(only on this PC)</span>}</strong>
        <div className="notes">
          {!notes.length && <span className="muted small">Pause on a moment and leave a note. Notes show up as yellow marks on the timeline.</span>}
          {notes.map((n) => (
            <div
              key={n.id}
              className="note"
              onClick={() => {
                player.pause();
                player.seek(n.t);
                setShown(n.drawing);
              }}
            >
              <div className="row">
                <span className="t">{formatTime(n.t)}</span>
                {target.kind === "remote" && <span className="small muted grow">{displayName(profiles, n.author_id)}</span>}
                {target.kind === "local" && <span className="grow" />}
                {n.drawing && <Pen size={12} className="muted" />}
                {(target.kind === "local" || n.author_id === session?.user.id) && (
                  <Trash2 size={13} className="muted" onClick={(e) => (e.stopPropagation(), removeNote(n))} />
                )}
              </div>
              {n.body && <span>{n.body}</span>}
            </div>
          ))}
        </div>
        <textarea
          className="input"
          placeholder={`Note at ${formatTime(player.time)}...`}
          value={text}
          onFocus={() => player.pause()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), addNote())}
        />
        <div className="row">
          <button
            className={"btn" + (drawing ? " primary" : "")}
            onClick={() => {
              player.pause();
              setDrawing(!drawing);
              setShown(null);
            }}
            title={yt ? "Drawing works on YouTube too, but pause first" : "Draw on the paused frame"}
          >
            {drawing ? <X size={15} /> : <Pen size={15} />} {drawing ? "Stop drawing" : "Draw"}
          </button>
          {drawing && strokes.length > 0 && (
            <button className="btn" onClick={() => setStrokes([])}>
              Clear
            </button>
          )}
          <div className="grow" />
          <button className="btn primary" onClick={addNote}>
            <Send size={15} /> Add note
          </button>
        </div>
      </div>
    </div>
  );
}
