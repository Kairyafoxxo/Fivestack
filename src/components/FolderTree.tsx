import { ask, askText } from "./dialogs";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderPlus, Inbox, Pencil, Trash2 } from "lucide-react";
import { db, newId, useCollection } from "../lib/db";
import { useApp } from "../lib/store";

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  kind: "lineup" | "plan";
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
  const { space } = useApp();
  const { rows } = useCollection<Omit<FolderRow, "id">>(space, "folder");
  const folders = useMemo(
    () =>
      rows
        .filter((r) => r.value.kind === kind)
        .map((r) => ({ id: r.id, ...r.value }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [rows, kind],
  );
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    onFolders?.(folders);
  }, [folders, onFolders]);

  const add = async (parent: string | null) => {
    const name = await askText(parent ? "New subfolder" : "New folder", { label: "Name", ok: "Create" });
    if (!name?.trim()) return;
    await db.put(space, "folder", newId(), { name: name.trim(), kind, parent_id: parent });
    if (parent) setOpen((o) => ({ ...o, [parent]: true }));
  };

  const rename = async (f: FolderRow) => {
    const name = await askText("Rename folder", { label: "Name", value: f.name });
    if (!name?.trim()) return;
    const { id, ...rest } = f;
    await db.put(space, "folder", id, { ...rest, name: name.trim() });
  };

  const remove = async (f: FolderRow) => {
    if (!(await ask(`Delete folder "${f.name}"?`, { message: "Its subfolders are deleted too. Anything inside moves to Unfiled.", ok: "Delete" }))) return;
    const doomed = new Set([f.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const x of folders) if (x.parent_id && doomed.has(x.parent_id) && !doomed.has(x.id)) (doomed.add(x.id), (grew = true));
    }
    for (const id of doomed) await db.del(space, "folder", id);
    if (typeof value === "string" && doomed.has(value)) onChange("all");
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
