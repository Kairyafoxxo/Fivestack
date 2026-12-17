import { useCallback, useEffect, useRef, useState } from "react";
import { Circle, FolderOpen, Pencil, Scissors, Share2, Square, Trash2, Zap } from "lucide-react";
import { Modal, Tabs, Topbar } from "../components/ui";
import VideoReview from "../components/VideoReview";
import { fileUrl, formatBytes, formatTime, native, onEvent, type MediaFile, type RecorderStatus } from "../lib/native";
import { displayName, inSpace, useApp } from "../lib/store";
import { sb } from "../lib/supabase";
import { signedUrl, uploadLocalFile } from "../lib/media";

/** Supabase's free plan caps a single upload at 50 MB. */
export const SHARE_LIMIT_MB = 48;

export function RecorderControls({ status, setStatus }: { status: RecorderStatus | null; setStatus: (s: RecorderStatus) => void }) {
  const { showToast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<RecorderStatus>) => {
    setBusy(true);
    try {
      setStatus(await f());
    } catch (e) {
      showToast(String(e));
    }
    setBusy(false);
  };
  return status?.buffering ? (
    <button className="btn" disabled={busy} onClick={() => run(native.stopBuffer)}>
      <Square size={14} /> Stop replay buffer
    </button>
  ) : (
    <button className="btn primary" disabled={busy} onClick={() => run(native.startBuffer)}>
      <Circle size={14} /> {busy ? "Starting..." : "Start replay buffer"}
    </button>
  );
}

export default function Clips({ status, setStatus }: { status: RecorderStatus | null; setStatus: (s: RecorderStatus) => void }) {
  const [tab, setTab] = useState<"mine" | "team">("mine");
  const [hotkey, setHotkey] = useState("F8");
  useEffect(() => {
    native.getSettings().then((s) => setHotkey(s.clipHotkey)).catch(() => {});
  }, []);
  return (
    <>
      <Topbar title="Clips">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "mine", label: "On this PC" },
            { id: "team", label: "Shared" },
          ]}
        />
        <span className="small muted">
          Press <span className="kbd">{hotkey}</span> in game to clip
        </span>
        {status?.buffering && (
          <button className="btn" onClick={() => native.saveClip()}>
            <Zap size={14} /> Clip now
          </button>
        )}
        <RecorderControls status={status} setStatus={setStatus} />
      </Topbar>
      <div className="page">{tab === "mine" ? <LocalClips /> : <SharedClips />}</div>
    </>
  );
}

function LocalClips() {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [open, setOpen] = useState<MediaFile | null>(null);
  const load = useCallback(() => native.listMedia("clips").then(setFiles).catch(() => {}), []);
  useEffect(() => {
    load();
    const off = onEvent("clip-saved", () => setTimeout(load, 300));
    return off;
  }, [load]);

  if (!files.length)
    return (
      <div className="empty">
        <strong>No clips yet</strong>
        <span>Start the replay buffer (it starts by itself when Valorant opens) and press your clip hotkey after a good round.</span>
      </div>
    );
  return (
    <>
      <div className="grid">
        {files.map((f) => (
          <div className="tile" key={f.path} onClick={() => setOpen(f)}>
            <div className="thumb" style={{ backgroundImage: f.thumb ? `url("${fileUrl(f.thumb)}")` : undefined }} />
            <div className="meta">
              <span className="title">{f.name}</span>
              <span className="small muted">
                {new Date(f.modified).toLocaleString()} · {formatBytes(f.size)}
              </span>
            </div>
          </div>
        ))}
      </div>
      {open && <LocalClipModal file={open} onClose={() => setOpen(null)} onChanged={() => (setOpen(null), load())} />}
    </>
  );
}

export async function shareLocalVideo(
  path: string,
  size: number,
  duration: number,
  title: string,
  space: string | null,
  progress: (s: string) => void,
) {
  let file = path;
  if (size > SHARE_LIMIT_MB * 1e6) {
    progress("Compressing to fit");
    file = await native.compressClip(path, duration, SHARE_LIMIT_MB - 2);
  }
  const storagePath = await uploadLocalFile(file, space, "clips", (p) => progress(`Uploading ${p}%`));
  const { error } = await sb()!.from("clips").insert({ title, storage_path: storagePath, team_id: space, size });
  if (error) throw new Error(error.message);
}

function LocalClipModal({ file, onClose, onChanged }: { file: MediaFile; onClose: () => void; onChanged: () => void }) {
  const { session, space, teams, showToast } = useApp();
  const v = useRef<HTMLVideoElement>(null);
  const [dur, setDur] = useState(0);
  const [inT, setIn] = useState(0);
  const [outT, setOut] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const spaceName = space ? teams.find((t) => t.id === space)?.name : "your account";

  const act = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await f();
    } catch (e) {
      showToast(String(e));
    }
    setBusy(null);
  };

  return (
    <Modal title={file.name} onClose={onClose}>
      <video
        ref={v}
        src={fileUrl(file.path)}
        controls
        autoPlay
        style={{ width: "100%", maxHeight: "60vh", background: "#000", borderRadius: 10 }}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
      />
      <div className="row">
        <button className="btn small" onClick={() => setIn(v.current?.currentTime ?? 0)}>
          Set start ({formatTime(inT)})
        </button>
        <button className="btn small" onClick={() => setOut(v.current?.currentTime ?? 0)}>
          Set end ({formatTime(outT ?? dur)})
        </button>
        <button
          className="btn small"
          disabled={!!busy || (outT ?? dur) <= inT}
          onClick={() =>
            act("Trimming", async () => {
              await native.trimMedia(file.path, inT, outT ?? dur);
              showToast("Trimmed copy saved");
              onChanged();
            })
          }
        >
          <Scissors size={14} /> Save trimmed copy
        </button>
        <div className="grow" />
        <button className="btn small" onClick={() => native.showInFolder(file.path)}>
          <FolderOpen size={14} /> Show in folder
        </button>
        <button
          className="btn small"
          onClick={() => {
            const name = prompt("Rename clip", file.name);
            if (name) act("Renaming", async () => (await native.renameMedia(file.path, name), onChanged()));
          }}
        >
          <Pencil size={14} /> Rename
        </button>
        <button
          className="btn small danger"
          onClick={() => confirm("Move this clip to the Recycle Bin?") && act("Deleting", async () => (await native.deleteMedia(file.path), onChanged()))}
        >
          <Trash2 size={14} /> Delete
        </button>
        <button
          className="btn small primary"
          disabled={!session || !!busy}
          title={session ? `Share to ${spaceName}` : "Sign in on the Team tab to share"}
          onClick={() =>
            act("Sharing", async () => {
              await shareLocalVideo(file.path, file.size, dur, file.name, space, setBusy);
              showToast(`Shared to ${spaceName}`);
            })
          }
        >
          <Share2 size={14} /> Share to {spaceName}
        </button>
      </div>
      {busy && <span className="muted small">{busy}...</span>}
    </Modal>
  );
}

interface ClipRow {
  id: string;
  title: string;
  storage_path: string;
  owner_id: string;
  team_id: string | null;
  created_at: string;
}

function SharedClips() {
  const { session, space, profiles } = useApp();
  const [rows, setRows] = useState<ClipRow[]>([]);
  const [open, setOpen] = useState<ClipRow | null>(null);
  const load = useCallback(async () => {
    if (!session) return;
    const { data } = await inSpace(sb()!.from("clips").select("*"), space, session.user.id).order("created_at", { ascending: false });
    setRows((data ?? []) as ClipRow[]);
  }, [session, space]);
  useEffect(() => {
    load();
  }, [load]);

  if (!session) return <div className="empty">Sign in on the Team tab to see clips your stack shared.</div>;
  if (!rows.length) return <div className="empty">Nothing shared here yet. Open a clip on this PC and hit Share.</div>;
  return (
    <>
      <div className="grid">
        {rows.map((r) => (
          <div className="tile" key={r.id} onClick={() => setOpen(r)}>
            <div className="thumb">▶</div>
            <div className="meta">
              <span className="title">{r.title}</span>
              <span className="small muted">
                {displayName(profiles, r.owner_id)} · {new Date(r.created_at).toLocaleDateString()}
              </span>
            </div>
          </div>
        ))}
      </div>
      {open && <SharedClipModal row={open} onClose={() => setOpen(null)} onDeleted={() => (setOpen(null), load())} />}
    </>
  );
}

function SharedClipModal({ row, onClose, onDeleted }: { row: ClipRow; onClose: () => void; onDeleted: () => void }) {
  const { session } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    signedUrl(row.storage_path).then(setUrl);
  }, [row.storage_path]);
  return (
    <Modal title={row.title} onClose={onClose}>
      {url ? <VideoReview src={url} target={{ kind: "remote", targetKind: "clip", targetId: row.id, teamId: row.team_id }} /> : <span className="muted">Loading...</span>}
      {session?.user.id === row.owner_id && (
        <div className="row">
          <button
            className="btn small danger"
            onClick={async () => {
              if (!confirm("Remove this shared clip for everyone?")) return;
              await sb()!.storage.from("media").remove([row.storage_path]);
              await sb()!.from("clips").delete().eq("id", row.id);
              onDeleted();
            }}
          >
            <Trash2 size={14} /> Unshare
          </button>
        </div>
      )}
    </Modal>
  );
}
