import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderPlus, Inbox, Pencil, Trash2 } from "lucide-react";
import { sb } from "../lib/supabase";
import { inSpace, useApp } from "../lib/store";

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  kind: "lineup" | "plan";
  team_id: string | null;
}

/** "all" = everything, null = unfiled, otherwise a folder id. */
export type FolderSel = "all" | null | string;

export default function FolderTree({
  kind,
  value,
  onChange,
  onFolders,
}: {
  kind: "lineup" | "plan";
  value: FolderSel;
  onChange: (v: FolderSel) => void;
  onFolders?: (f: FolderRow[]) => void;
}) {
  const { session, space, showToast } = useApp();
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    const c = sb();
    if (!c || !session) return;
    const { data } = await inSpace(c.from("folders").select("*").eq("kind", kind), space, session.user.id).order("name");
    const list = (data ?? []) as FolderRow[];
    setFolders(list);
    onFolders?.(list);
  }, [kind, space, session, onFolders]);

  useEffect(() => {
    load();
  }, [load]);

  const add = async (parent: string | null) => {
    const name = prompt(parent ? "Subfolder name" : "Folder name");
    if (!name?.trim()) return;
    const { error } = await sb()!.from("folders").insert({ name: name.trim(), kind, parent_id: parent, team_id: space });
    if (error) showToast(error.message);
    if (parent) setOpen((o) => ({ ...o, [parent]: true }));
    load();
  };

  const rename = async (f: FolderRow) => {
    const name = prompt("Rename folder", f.name);
    if (!name?.trim()) return;
    await sb()!.from("folders").update({ name: name.trim() }).eq("id", f.id);
    load();
  };

  const remove = async (f: FolderRow) => {
    if (!confirm(`Delete folder "${f.name}"? Items inside move to Unfiled.`)) return;
    const { error } = await sb()!.from("folders").delete().eq("id", f.id);
    if (error) showToast(error.message);
    if (value === f.id) onChange("all");
    load();
  };

  const renderLevel = (parent: string | null, depth: number) =>
    folders
      .filter((f) => f.parent_id === parent)
      .map((f) => {
        const kids = folders.some((x) => x.parent_id === f.id);
        return (
          <div key={f.id}>
            <div
              className={"folder" + (value === f.id ? " active" : "")}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => onChange(f.id)}
            >
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen((o) => ({ ...o, [f.id]: !o[f.id] }));
                }}
                style={{ width: 14, display: "inline-flex" }}
              >
                {kids && (open[f.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
              </span>
              <Folder size={15} />
              <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {f.name}
              </span>
              {value === f.id && (
                <>
                  <FolderPlus size={14} onClick={(e) => (e.stopPropagation(), add(f.id))} />
                  <Pencil size={13} onClick={(e) => (e.stopPropagation(), rename(f))} />
                  <Trash2 size={13} onClick={(e) => (e.stopPropagation(), remove(f))} />
                </>
              )}
            </div>
            {kids && open[f.id] && renderLevel(f.id, depth + 1)}
          </div>
        );
      });

  return (
    <div className="col" style={{ gap: 2 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong className="small muted">FOLDERS</strong>
        <button className="icon-btn" title="New folder" onClick={() => add(null)}>
          <FolderPlus size={16} />
        </button>
      </div>
      <div className={"folder" + (value === "all" ? " active" : "")} onClick={() => onChange("all")}>
        <Inbox size={15} /> All
      </div>
      <div className={"folder" + (value === null ? " active" : "")} onClick={() => onChange(null)}>
        <Folder size={15} /> Unfiled
      </div>
      {renderLevel(null, 0)}
    </div>
  );
}
