import { ask, askText } from "../components/dialogs";
import { useCallback, useEffect, useRef, useState } from "react";
import { Circle, FolderOpen, Pencil, Scissors, Share2, Square, Trash2, Zap } from "lucide-react";
import { Modal, Tabs, Topbar } from "../components/ui";
import ShareVideo from "../components/ShareVideo";
import SharedVideos from "../components/SharedVideos";
import { fileUrl, formatBytes, formatTime, native, onEvent, type MediaFile, type RecorderStatus } from "../lib/native";
import { spaceName, useApp } from "../lib/store";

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
      <div className="page">
        {status?.lastError && !status.buffering && (
          <div className="card col" style={{ borderColor: "var(--accent)", marginBottom: 14 }}>
            <strong>Recording isn't running</strong>
            <span className="small muted" style={{ userSelect: "text" }}>{status.lastError}</span>
            <span className="small muted">
              If this happens when Valorant opens, set Valorant's Display Mode to Windowed Fullscreen, then press Start replay buffer. You can also try Settings, then Test GPU encoder.
            </span>
          </div>
        )}
        {tab === "mine" ? <LocalClips /> : <SharedVideos kind="clip" />}
      </div>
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

function LocalClipModal({ file, onClose, onChanged }: { file: MediaFile; onClose: () => void; onChanged: () => void }) {
  const { space, teams, showToast } = useApp();
  const v = useRef<HTMLVideoElement>(null);
  const [sharing, setSharing] = useState(false);
  const [dur, setDur] = useState(0);
  const [inT, setIn] = useState(0);
  const [outT, setOut] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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
          onClick={async () => {
            const name = await askText("Rename clip", { label: "Name", value: file.name });
            if (name) act("Renaming", async () => (await native.renameMedia(file.path, name), onChanged()));
          }}
        >
          <Pencil size={14} /> Rename
        </button>
        <button
          className="btn small danger"
          onClick={async () => (await ask("Delete this clip?", { message: "It goes to the Recycle Bin.", ok: "Delete" })) && act("Deleting", async () => (await native.deleteMedia(file.path), onChanged()))}
        >
          <Trash2 size={14} /> Delete
        </button>
        <button className="btn small primary" onClick={() => setSharing(true)}>
          <Share2 size={14} /> Share to {spaceName(teams, space)}
        </button>
      </div>
      {busy && <span className="muted small">{busy}...</span>}
      {sharing && <ShareVideo kind="clip" localPath={file.path} defaultTitle={file.name} onClose={() => setSharing(false)} onDone={() => setSharing(false)} />}
    </Modal>
  );
}

