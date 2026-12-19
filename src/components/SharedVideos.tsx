import { ask } from "./dialogs";
import { useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { Modal } from "./ui";
import VideoReview from "./VideoReview";
import ShareVideo, { type SharedVideo } from "./ShareVideo";
import { db, useCollection } from "../lib/db";
import { displayName, useApp } from "../lib/store";
import { youtubeId } from "../lib/media";

type Row = SharedVideo & { id: string; by: string; at: number };

/** Team feed of shared clip or VOD links, each with live review notes. */
export default function SharedVideos({ kind }: { kind: "clip" | "vod" }) {
  const { space, names, me, teams } = useApp();
  const { rows } = useCollection<SharedVideo>(space, "video");
  const list: Row[] = useMemo(
    () => rows.filter((r) => r.value.kind === kind).map((r) => ({ ...r.value, id: r.id, by: r.author, at: r.ts })),
    [rows, kind],
  );
  const [open, setOpen] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const team = teams.find((t) => t.id === space);

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <span className="muted grow">
          {team?.personal
            ? "This is your personal space. Switch to a team (bottom left) to share with your stack."
            : "Links shared here sync to everyone in the team. Notes and drawings on YouTube videos sync live."}
        </span>
        <button className="btn" onClick={() => setAdding(true)}>
          <Plus size={14} /> Add link
        </button>
      </div>
      {!list.length ? (
        <div className="empty">Nothing shared yet.</div>
      ) : (
        <div className="grid">
          {list.map((r) => {
            const yt = youtubeId(r.url);
            return (
              <div className="tile" key={r.id} onClick={() => (yt ? setOpen(r) : openUrl(r.url))}>
                <div className="thumb" style={{ backgroundImage: yt ? `url(https://i.ytimg.com/vi/${yt}/mqdefault.jpg)` : undefined }}>
                  {!yt && <ExternalLink />}
                </div>
                <div className="meta">
                  <span className="title">{r.title}</span>
                  <span className="small muted">
                    {[r.map, r.result].filter(Boolean).join(" · ")}
                    {r.map || r.result ? " · " : ""}
                    {displayName(names, r.by, me)} · {new Date(r.at).toLocaleDateString()}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {open && (
        <Modal title={open.title} onClose={() => setOpen(null)}>
          <VideoReview src={open.url} target={{ kind: "team", videoId: open.id }} />
          <div className="row">
            <button className="btn small" onClick={() => openUrl(open.url)}>
              <ExternalLink size={13} /> Open on YouTube
            </button>
            <div className="grow" />
            <button
              className="btn small danger"
              onClick={async () => {
                if (!(await ask("Remove this video from the team?", { message: "Its review notes are removed too.", ok: "Remove" }))) return;
                const notes = await db.list<{ target: string }>(space, "note");
                for (const n of notes.filter((n) => n.value.target === open.id)) await db.del(space, "note", n.id);
                await db.del(space, "video", open.id);
                setOpen(null);
              }}
            >
              <Trash2 size={13} /> Remove
            </button>
          </div>
        </Modal>
      )}
      {adding && <ShareVideo kind={kind} onClose={() => setAdding(false)} onDone={() => setAdding(false)} />}
    </div>
  );
}
