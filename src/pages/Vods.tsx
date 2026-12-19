import { ask } from "../components/dialogs";
import { useCallback, useEffect, useState } from "react";
import { Circle, FolderOpen, Share2, Square, Trash2 } from "lucide-react";
import { Modal, Tabs, Topbar } from "../components/ui";
import VideoReview from "../components/VideoReview";
import ShareVideo from "../components/ShareVideo";
import SharedVideos from "../components/SharedVideos";
import { fileUrl, formatBytes, native, onEvent, type MediaFile, type RecorderStatus } from "../lib/native";
import { useApp } from "../lib/store";

export default function Vods({ status, setStatus }: { status: RecorderStatus | null; setStatus: (s: RecorderStatus) => void }) {
  const [tab, setTab] = useState<"mine" | "team">("mine");
  const { showToast } = useApp();
  return (
    <>
      <Topbar title="VODs & review">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "mine", label: "Recorded on this PC" },
            { id: "team", label: "Team reviews" },
          ]}
        />
        <button
          className={"btn" + (status?.vodRecording ? "" : " primary")}
          onClick={async () => {
            try {
              await native.toggleVod();
              setStatus(await native.getStatus());
            } catch (e) {
              showToast(String(e));
            }
          }}
        >
          {status?.vodRecording ? <Square size={14} /> : <Circle size={14} />}
          {status?.vodRecording ? "Stop & save VOD" : "Record VOD"}
        </button>
      </Topbar>
      <div className="page">{tab === "mine" ? <LocalVods /> : <SharedVideos kind="vod" />}</div>
    </>
  );
}

function LocalVods() {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [open, setOpen] = useState<MediaFile | null>(null);
  const load = useCallback(() => native.listMedia("vods").then(setFiles).catch(() => {}), []);
  useEffect(() => {
    load();
    return onEvent("vod-saved", () => setTimeout(load, 300));
  }, [load]);

  if (!files.length)
    return (
      <div className="empty">
        <strong>No VODs yet</strong>
        <span>Turn on "Record full matches" in Settings and every session is saved here, or hit Record VOD.</span>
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
      {open && <LocalVodModal file={open} onClose={() => setOpen(null)} onChanged={() => (setOpen(null), load())} />}
    </>
  );
}

function LocalVodModal({ file, onClose, onChanged }: { file: MediaFile; onClose: () => void; onChanged: () => void }) {
  const [sharing, setSharing] = useState(false);
  return (
    <Modal title={file.name} onClose={onClose}>
      <VideoReview src={fileUrl(file.path)} target={{ kind: "local", key: file.path }} />
      <div className="row">
        <button className="btn small" onClick={() => native.showInFolder(file.path)}>
          <FolderOpen size={14} /> Show in folder
        </button>
        <button
          className="btn small danger"
          onClick={async () => {
            if (!(await ask("Delete this VOD?", { message: "It goes to the Recycle Bin.", ok: "Delete" }))) return;
            await native.deleteMedia(file.path);
            onChanged();
          }}
        >
          <Trash2 size={14} /> Delete
        </button>
        <div className="grow" />
        <button className="btn small primary" onClick={() => setSharing(true)}>
          <Share2 size={14} /> Start a team review
        </button>
      </div>
      {sharing && <ShareVideo kind="vod" localPath={file.path} defaultTitle={file.name} onClose={() => setSharing(false)} onDone={() => setSharing(false)} />}
    </Modal>
  );
}

