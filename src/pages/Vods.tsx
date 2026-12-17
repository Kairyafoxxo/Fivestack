import { useCallback, useEffect, useState } from "react";
import { Circle, FolderOpen, Plus, Share2, Square, Trash2 } from "lucide-react";
import { Modal, Tabs, Topbar } from "../components/ui";
import VideoReview from "../components/VideoReview";
import { fileUrl, formatBytes, native, onEvent, type MediaFile, type RecorderStatus } from "../lib/native";
import { displayName, inSpace, useApp } from "../lib/store";
import { sb } from "../lib/supabase";
import { pickFiles, signedUrl, uploadLocalFile, youtubeId } from "../lib/media";

interface VodRow {
  id: string;
  title: string;
  source_kind: "upload" | "youtube" | "url";
  source: string;
  map: string | null;
  result: string | null;
  owner_id: string;
  team_id: string | null;
  created_at: string;
}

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
      <div className="page">{tab === "mine" ? <LocalVods /> : <TeamReviews />}</div>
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
  const { session } = useApp();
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
            if (!confirm("Move this VOD to the Recycle Bin?")) return;
            await native.deleteMedia(file.path);
            onChanged();
          }}
        >
          <Trash2 size={14} /> Delete
        </button>
        <div className="grow" />
        <button className="btn small primary" disabled={!session} onClick={() => setSharing(true)}>
          <Share2 size={14} /> Start a team review
        </button>
      </div>
      {sharing && <NewReview localFile={file} onClose={() => setSharing(false)} onDone={() => setSharing(false)} />}
    </Modal>
  );
}

function NewReview({ localFile, onClose, onDone }: { localFile?: MediaFile; onClose: () => void; onDone: () => void }) {
  const { space, teams, maps, showToast } = useApp();
  const [title, setTitle] = useState(localFile?.name ?? "");
  const [link, setLink] = useState("");
  const [map, setMap] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const spaceName = space ? teams.find((t) => t.id === space)?.name : "just you";

  const create = async (kind: "youtube" | "url" | "upload", source: string) => {
    const { error } = await sb()!
      .from("vods")
      .insert({ title: title || "Untitled VOD", source_kind: kind, source, map: map || null, result: result || null, team_id: space });
    if (error) throw new Error(error.message);
  };

  return (
    <Modal title={`New team review (${spaceName})`} onClose={onClose} narrow>
      <label className="field">
        Title
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ascent scrim vs ..." />
      </label>
      <div className="row">
        <label className="field grow">
          Map
          <select className="input" value={map} onChange={(e) => setMap(e.target.value)}>
            <option value="">-</option>
            {maps.map((m) => (
              <option key={m.uuid}>{m.name}</option>
            ))}
          </select>
        </label>
        <label className="field grow">
          Result
          <input className="input" value={result} onChange={(e) => setResult(e.target.value)} placeholder="13-9 W" />
        </label>
      </div>
      <label className="field">
        YouTube link (best for full matches: upload as Unlisted)
        <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://youtu.be/..." />
      </label>
      <div className="row">
        <button
          className="btn primary"
          disabled={!link || !!busy}
          onClick={async () => {
            try {
              await create(youtubeId(link) ? "youtube" : "url", link);
              showToast("Review created");
              onDone();
            } catch (e) {
              showToast(String(e));
            }
          }}
        >
          Create from link
        </button>
        <span className="muted small">or</span>
        <button
          className="btn"
          disabled={!!busy}
          title="Uploads the file to your team storage. Free Supabase plans cap files at 50 MB, so this suits short VODs and rounds."
          onClick={async () => {
            const path = localFile?.path ?? (await pickFiles("video", false))[0];
            if (!path) return;
            try {
              const sp = await uploadLocalFile(path, space, "vods", (p) => setBusy(`Uploading ${p}%`));
              await create("upload", sp);
              showToast("Review created");
              onDone();
            } catch (e) {
              showToast(String(e));
            }
            setBusy(null);
          }}
        >
          Upload file
        </button>
      </div>
      {busy && <span className="muted small">{busy}...</span>}
      {localFile && localFile.size > 50e6 && (
        <span className="small muted">
          This VOD is {formatBytes(localFile.size)}. Supabase's free plan only takes files up to 50 MB, so upload it to YouTube as Unlisted and paste the link.
        </span>
      )}
    </Modal>
  );
}

function TeamReviews() {
  const { session, space, profiles } = useApp();
  const [rows, setRows] = useState<VodRow[]>([]);
  const [open, setOpen] = useState<VodRow | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    if (!session) return;
    const { data } = await inSpace(sb()!.from("vods").select("*"), space, session.user.id).order("created_at", { ascending: false });
    setRows((data ?? []) as VodRow[]);
  }, [session, space]);
  useEffect(() => {
    load();
  }, [load]);

  if (!session) return <div className="empty">Sign in on the Team tab to review VODs together.</div>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <span className="muted grow">Everyone in the team can leave timestamped notes and drawings. Notes sync live.</span>
        <button className="btn" onClick={() => setCreating(true)}>
          <Plus size={14} /> New review from link or file
        </button>
      </div>
      {!rows.length ? (
        <div className="empty">No team reviews yet.</div>
      ) : (
        <div className="grid">
          {rows.map((r) => {
            const yt = r.source_kind === "youtube" ? youtubeId(r.source) : null;
            return (
              <div className="tile" key={r.id} onClick={() => setOpen(r)}>
                <div className="thumb" style={{ backgroundImage: yt ? `url(https://i.ytimg.com/vi/${yt}/mqdefault.jpg)` : undefined }}>
                  {!yt && "▶"}
                </div>
                <div className="meta">
                  <span className="title">{r.title}</span>
                  <span className="small muted">
                    {[r.map, r.result].filter(Boolean).join(" · ")} {r.map || r.result ? "·" : ""} {displayName(profiles, r.owner_id)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {open && <ReviewModal row={open} onClose={() => setOpen(null)} onDeleted={() => (setOpen(null), load())} />}
      {creating && <NewReview onClose={() => setCreating(false)} onDone={() => (setCreating(false), load())} />}
    </div>
  );
}

function ReviewModal({ row, onClose, onDeleted }: { row: VodRow; onClose: () => void; onDeleted: () => void }) {
  const { session } = useApp();
  const [src, setSrc] = useState<string | null>(row.source_kind === "upload" ? null : row.source);
  useEffect(() => {
    if (row.source_kind === "upload") signedUrl(row.source).then(setSrc);
  }, [row]);
  return (
    <Modal title={row.title} onClose={onClose}>
      {src ? <VideoReview src={src} target={{ kind: "remote", targetKind: "vod", targetId: row.id, teamId: row.team_id }} /> : <span className="muted">Loading...</span>}
      {session?.user.id === row.owner_id && (
        <div className="row">
          <button
            className="btn small danger"
            onClick={async () => {
              if (!confirm("Delete this review and its notes?")) return;
              if (row.source_kind === "upload") await sb()!.storage.from("media").remove([row.source]);
              await sb()!.from("notes").delete().eq("target_id", row.id);
              await sb()!.from("vods").delete().eq("id", row.id);
              onDeleted();
            }}
          >
            <Trash2 size={14} /> Delete review
          </button>
        </div>
      )}
    </Modal>
  );
}
