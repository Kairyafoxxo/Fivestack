import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronLeft, ChevronRight, Maximize, Pause, Pen, Play, Send, SkipBack, SkipForward, Trash2, Volume2, VolumeX, X,
} from "lucide-react";
import Timeline from "./Timeline";
import { db, newId, useCollection } from "../lib/db";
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

/** Where notes live: synced with the team (per shared video), or local-only (per file). */
export type NoteTarget = { kind: "team"; videoId: string } | { kind: "local"; key: string };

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

export interface PlayerHandle {
  time: number;
  duration: number;
  seek: (t: number) => void;
  pause: () => void;
}

export default function VideoReview({
  src,
  target,
  markers = [],
  range,
  playerRef,
  below,
  onKey,
}: {
  src: string;
  target: NoteTarget;
  /** VOD moment markers, in seconds. */
  markers?: number[];
  /** Highlighted in/out selection on the timeline. */
  range?: { start: number; end: number } | null;
  playerRef?: React.MutableRefObject<PlayerHandle | null>;
  /** Extra controls under the player (e.g. cutting tools). */
  below?: ReactNode;
  /** Extra keyboard shortcuts (return true if handled). */
  onKey?: (e: KeyboardEvent) => boolean;
}) {
  const { space, me, names } = useApp();
  const [localNotes, setLocalNotes] = useState<Note[]>([]);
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
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const resumeAfterScrub = useRef(false);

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
        seek: (t) => {
          if (!video.current) return;
          const c = Math.min(Math.max(0, t), video.current.duration || t);
          video.current.currentTime = c;
          setState((s) => ({ ...s, time: c }));
        },
        toggle: () => (video.current?.paused ? video.current.play() : video.current?.pause()),
        pause: () => video.current?.pause(),
        setRate: (r) => video.current && (video.current.playbackRate = r),
      };

  if (playerRef) playerRef.current = { time: player.time, duration: player.duration, seek: player.seek, pause: player.pause };
  const step = (d: number) => (player.pause(), player.seek(player.time + d));
  const sortedMarks = [...markers].sort((a, b) => a - b);
  const jumpMark = (dir: 1 | -1) => {
    const t = player.time;
    const m = dir > 0 ? sortedMarks.find((x) => x > t + 0.5) : [...sortedMarks].reverse().find((x) => x < t - 0.5);
    if (m != null) player.seek(Math.max(0, m - 3)); // a few seconds of lead-in
  };
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());

  // ---- notes storage
  const team = useCollection<Omit<Note, "id" | "author_id"> & { target: string }>(space, "note");
  const notes: Note[] =
    target.kind === "local"
      ? localNotes
      : team.rows
          .filter((r) => r.value.target === target.videoId)
          .map((r) => ({ id: r.id, t: r.value.t, body: r.value.body, drawing: r.value.drawing, author_id: r.author }))
          .sort((a, b) => a.t - b.t);

  const localKey = target.kind === "local" ? target.key : "";
  useEffect(() => {
    if (localKey) setLocalNotes(local.read());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localKey]);

  const addNote = async () => {
    if (!text.trim() && !strokes.length) return;
    const n: Note = { id: newId(), t: player.time, body: text.trim(), drawing: strokes.length ? strokes : null };
    if (target.kind === "local") {
      const all = [...local.read(), n].sort((a, b) => a.t - b.t);
      local.write(all);
      setLocalNotes(all);
    } else {
      await db.put(space, "note", n.id, { target: target.videoId, t: n.t, body: n.body, drawing: n.drawing });
    }
    setText("");
    setStrokes([]);
    setDrawing(false);
  };

  const removeNote = async (n: Note) => {
    if (target.kind === "local") {
      const all = local.read().filter((x) => x.id !== n.id);
      local.write(all);
      setLocalNotes(all);
    } else {
      await db.del(space, "note", n.id);
    }
  };

  // ---- keyboard: space play/pause, arrows seek, , . frame step
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName.match(/INPUT|TEXTAREA|SELECT/)) return;
      if (document.querySelectorAll(".modal").length > 1) return; // a dialog is on top
      if (onKey?.(e)) return;
      const k = e.key.toLowerCase();
      const small = e.shiftKey ? 1 : 5;
      if (k === " " || k === "k") (e.preventDefault(), player.toggle());
      else if (k === "arrowleft") (e.preventDefault(), player.seek(Math.max(0, player.time - small)));
      else if (k === "arrowright") (e.preventDefault(), player.seek(player.time + small));
      else if (k === "j") player.seek(Math.max(0, player.time - 10));
      else if (k === "l") player.seek(player.time + 10);
      else if (k === ",") step(-1 / 60);
      else if (k === ".") step(1 / 60);
      else if (k === "m" && video.current) (video.current.muted = !video.current.muted), setMuted(video.current.muted);
      else if (k === "f" && !yt) fullscreen();
      else if (k === "[") jumpMark(-1);
      else if (k === "]") jumpMark(1);
      else if (/^[0-9]$/.test(k) && !e.ctrlKey) player.seek((Number(k) / 10) * (player.duration || 0));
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
        <div className="video-box" ref={box}>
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
              // Read the values now: React clears currentTarget before the updater runs.
              onTimeUpdate={(e) => {
                const time = e.currentTarget.currentTime;
                setState((s) => ({ ...s, time }));
              }}
              onLoadedMetadata={(e) => {
                const duration = e.currentTarget.duration;
                setState((s) => ({ ...s, duration }));
              }}
              onDurationChange={(e) => {
                const duration = e.currentTarget.duration;
                if (Number.isFinite(duration)) setState((s) => ({ ...s, duration }));
              }}
              onPlay={() => (setState((s) => ({ ...s, playing: true })), setShown(null))}
              onPause={() => setState((s) => ({ ...s, playing: false }))}
              onVolumeChange={(e) => (setMuted(e.currentTarget.muted), setVolume(e.currentTarget.volume))}
              onDoubleClick={() => !drawing && fullscreen()}
              preload="auto"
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
        <Timeline
          time={player.time}
          duration={player.duration}
          onSeek={player.seek}
          notes={notes.map((n) => ({ t: n.t, title: n.body }))}
          markers={markers}
          range={range}
          onScrub={(on) => {
            if (on) {
              resumeAfterScrub.current = player.playing;
              player.pause();
            } else if (resumeAfterScrub.current) player.toggle();
          }}
        />
        <div className="player-bar">
          <button className="icon-btn" title="Play / pause (Space)" onClick={player.toggle}>
            {player.playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
          <button className="icon-btn" title="Back 5s (←, Shift+← 1s)" onClick={() => player.seek(Math.max(0, player.time - 5))}>
            <SkipBack size={16} />
          </button>
          <button className="icon-btn" title="Forward 5s (→)" onClick={() => player.seek(player.time + 5)}>
            <SkipForward size={16} />
          </button>
          <button className="icon-btn" title="Previous frame (,)" onClick={() => step(-1 / 60)}>
            <ChevronLeft size={16} />
          </button>
          <button className="icon-btn" title="Next frame (.)" onClick={() => step(1 / 60)}>
            <ChevronRight size={16} />
          </button>
          <span className="t small">
            {formatTime(player.time)} / {formatTime(player.duration)}
          </span>
          {sortedMarks.length > 0 && (
            <>
              <button className="btn small" title="Previous marked moment ([)" onClick={() => jumpMark(-1)}>
                ◀ Moment
              </button>
              <button className="btn small" title="Next marked moment (])" onClick={() => jumpMark(1)}>
                Moment ▶
              </button>
            </>
          )}
          <div className="grow" />
          <select
            className="input"
            style={{ width: 76 }}
            title="Playback speed"
            value={rate}
            onChange={(e) => {
              const r = Number(e.target.value);
              setRateState(r);
              player.setRate(r);
            }}
          >
            {[0.1, 0.25, 0.5, 0.75, 1, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
          {!yt && (
            <>
              <button
                className="icon-btn"
                title="Mute (M)"
                onClick={() => video.current && ((video.current.muted = !video.current.muted), setMuted(video.current.muted))}
              >
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                style={{ width: 80 }}
                onChange={(e) => {
                  if (!video.current) return;
                  video.current.volume = Number(e.target.value);
                  video.current.muted = false;
                }}
              />
              <button className="icon-btn" title="Fullscreen (F)" onClick={fullscreen}>
                <Maximize size={16} />
              </button>
            </>
          )}
        </div>
        <span className="small muted">
          Space play · ←/→ 5s (Shift 1s) · J/L 10s · , . frame · 0-9 jump · drag the bar to scrub{sortedMarks.length ? " · [ ] moments" : ""}
        </span>
        {below}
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
                {target.kind === "team" && <span className="small muted grow">{displayName(names, n.author_id, me)}</span>}
                {target.kind === "local" && <span className="grow" />}
                {n.drawing && <Pen size={12} className="muted" />}
                {(target.kind === "local" || n.author_id === me) && (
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
