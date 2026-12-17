import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, FolderOpen } from "lucide-react";
import { Modal } from "./ui";
import { db, newId } from "../lib/db";
import { native } from "../lib/native";
import { spaceName, useApp } from "../lib/store";
import { youtubeId } from "../lib/media";

export interface SharedVideo {
  kind: "clip" | "vod";
  title: string;
  url: string;
  map: string | null;
  result: string | null;
}

/**
 * Videos stay on your drive. To share one, upload it to YouTube as Unlisted
 * and paste the link; the link (not the file) syncs to the team, and review
 * notes attach to it.
 */
export default function ShareVideo({
  kind,
  localPath,
  defaultTitle,
  onClose,
  onDone,
}: {
  kind: "clip" | "vod";
  localPath?: string;
  defaultTitle?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { space, teams, maps, showToast } = useApp();
  const [title, setTitle] = useState(defaultTitle ?? "");
  const [url, setUrl] = useState("");
  const [map, setMap] = useState("");
  const [result, setResult] = useState("");
  const valid = /^https:\/\//.test(url.trim());

  return (
    <Modal title={`Share to ${spaceName(teams, space)}`} onClose={onClose} narrow>
      {localPath && (
        <div className="col small">
          <span className="muted">
            1. Upload the video to YouTube as <strong>Unlisted</strong> (only people with the link can see it).
          </span>
          <div className="row">
            <button className="btn small" onClick={() => openUrl("https://www.youtube.com/upload")}>
              <ExternalLink size={13} /> Open YouTube upload
            </button>
            <button className="btn small" onClick={() => native.showInFolder(localPath)}>
              <FolderOpen size={13} /> Show file
            </button>
          </div>
          <span className="muted">2. Paste the link below.</span>
        </div>
      )}
      <label className="field">
        Link (YouTube, Medal, Drive...)
        <input className="input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://youtu.be/..." />
      </label>
      <label className="field">
        Title
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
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
        {kind === "vod" && (
          <label className="field grow">
            Result
            <input className="input" value={result} onChange={(e) => setResult(e.target.value)} placeholder="13-9 W" />
          </label>
        )}
      </div>
      {url && !youtubeId(url) && valid && (
        <span className="small muted">Not a YouTube link: teammates get a button to open it, but notes and drawings only work on YouTube videos.</span>
      )}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!valid}
          onClick={async () => {
            try {
              await db.put<SharedVideo>(space, "video", newId(), {
                kind,
                title: title.trim() || "Untitled",
                url: url.trim(),
                map: map || null,
                result: result || null,
              });
              showToast("Shared");
              onDone();
            } catch (e) {
              showToast(String(e));
            }
          }}
        >
          Share
        </button>
      </div>
    </Modal>
  );
}
