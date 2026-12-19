import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, FolderOpen, Pencil, Scissors, Trash2 } from "lucide-react";
import VideoReview, { type PlayerHandle } from "./VideoReview";
import { Modal } from "./ui";
import { ask, askText } from "./dialogs";
import { fileUrl, formatTime, native, type MediaFile } from "../lib/native";
import { useApp } from "../lib/store";

/**
 * Player for a clip or VOD on this PC: full review player, plus cutting
 * (I / O to set in and out), a small copy for Discord, rename and delete.
 */
export default function MediaViewer({
  file,
  kind,
  onClose,
  onChanged,
  shareButton,
}: {
  file: MediaFile;
  kind: "clip" | "vod";
  onClose: () => void;
  onChanged: () => void;
  shareButton?: ReactNode;
}) {
  const { showToast } = useApp();
  const player = useRef<PlayerHandle | null>(null);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [markers, setMarkers] = useState<number[]>([]);

  useEffect(() => {
    if (kind === "vod") native.mediaMarkers(file.path).then(setMarkers).catch(() => {});
  }, [file.path, kind]);

  const setIn = () => {
    const t = player.current?.time ?? 0;
    const d = player.current?.duration ?? 0;
    setRange((r) => ({ start: t, end: r && r.end > t ? r.end : Math.min(d, t + 30) }));
  };
  const setOut = () => {
    const t = player.current?.time ?? 0;
    setRange((r) => ({ start: r && r.start < t ? r.start : Math.max(0, t - 30), end: t }));
  };

  const act = async (label: string, f: () => Promise<string | void>) => {
    setBusy(label);
    try {
      const out = await f();
      if (out) showToast(`Saved to Clips: ${out.split(/[\\/]/).pop()}`);
    } catch (e) {
      showToast(String(e));
    }
    setBusy(null);
  };

  const len = range ? range.end - range.start : 0;

  return (
    <Modal title={file.name} onClose={onClose}>
      <VideoReview
        src={fileUrl(file.path)}
        target={{ kind: "local", key: file.path }}
        markers={markers}
        range={range}
        playerRef={player}
        onKey={(e) => {
          const k = e.key.toLowerCase();
          if (k === "i") return setIn(), true;
          if (k === "o") return setOut(), true;
          return false;
        }}
        below={
          <div className="card col" style={{ gap: 8, padding: 10 }}>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <Scissors size={15} className="muted" />
              <button className="btn small" title="Set the start here (I)" onClick={setIn}>
                Start here {range ? `(${formatTime(range.start)})` : ""}
              </button>
              <button className="btn small" title="Set the end here (O)" onClick={setOut}>
                End here {range ? `(${formatTime(range.end)})` : ""}
              </button>
              {range && (
                <>
                  <button className="btn small" onClick={() => player.current?.seek(range.start)}>
                    Play from start
                  </button>
                  <button className="btn small" onClick={() => setRange(null)}>
                    Clear
                  </button>
                </>
              )}
              <div className="grow" />
              <button
                className="btn small primary"
                disabled={!!busy || !range || len <= 0.2}
                title={len > 180 ? "Long cuts snap to the nearest second so they save instantly" : "Frame-accurate cut"}
                onClick={() => range && act("Saving the cut", () => native.trimMedia(file.path, range.start, range.end))}
              >
                Save {formatTime(len)} as clip
              </button>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button
                className="btn small"
                disabled={!!busy}
                title="Re-encodes a copy under 10 MB that Discord accepts without Nitro"
                onClick={() =>
                  act("Making a Discord-size copy", async () => {
                    const src = range && len > 0.2 ? await native.trimMedia(file.path, range.start, range.end) : file.path;
                    return native.exportSmall(src, 10);
                  })
                }
              >
                <Download size={14} /> {range ? "Export the cut for Discord" : "Export for Discord"} (10 MB)
              </button>
              <button className="btn small" onClick={() => native.showInFolder(file.path)}>
                <FolderOpen size={14} /> Show in folder
              </button>
              <button
                className="btn small"
                onClick={async () => {
                  const name = await askText(kind === "clip" ? "Rename clip" : "Rename VOD", { label: "Name", value: file.name });
                  if (name) act("Renaming", async () => (await native.renameMedia(file.path, name), onChanged()));
                }}
              >
                <Pencil size={14} /> Rename
              </button>
              <button
                className="btn small danger"
                onClick={async () => {
                  if (!(await ask(kind === "clip" ? "Delete this clip?" : "Delete this VOD?", { message: "It goes to the Recycle Bin.", ok: "Delete" }))) return;
                  act("Deleting", async () => (await native.deleteMedia(file.path), onChanged()));
                }}
              >
                <Trash2 size={14} /> Delete
              </button>
              <div className="grow" />
              {busy && <span className="small muted">{busy}...</span>}
              {shareButton}
            </div>
          </div>
        }
      />
    </Modal>
  );
}
