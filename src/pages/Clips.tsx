import { useCallback, useEffect, useState } from "react";
import { Circle, Share2, Square, Zap } from "lucide-react";
import { Tabs, Topbar } from "../components/ui";
import ShareVideo from "../components/ShareVideo";
import MediaViewer from "../components/MediaViewer";
import SharedVideos from "../components/SharedVideos";
import { fileUrl, formatBytes, native, onEvent, type MediaFile, type RecorderStatus } from "../lib/native";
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
  const { space, teams } = useApp();
  const [sharing, setSharing] = useState(false);
  return (
    <>
      <MediaViewer
        file={file}
        kind="clip"
        onClose={onClose}
        onChanged={onChanged}
        shareButton={
          <button className="btn small primary" onClick={() => setSharing(true)}>
            <Share2 size={14} /> Share to {spaceName(teams, space)}
          </button>
        }
      />
      {sharing && <ShareVideo kind="clip" localPath={file.path} defaultTitle={file.name} onClose={() => setSharing(false)} onDone={() => setSharing(false)} />}
    </>
  );
}
