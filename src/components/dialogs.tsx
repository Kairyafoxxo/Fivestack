import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Modal } from "./ui";

/**
 * In-app replacements for window.confirm / window.prompt, which show native
 * Windows popups. Both return promises: `if (!(await ask("Delete?"))) return;`
 */
type Req =
  | { kind: "confirm"; title: string; message?: string; ok: string; danger: boolean; resolve: (v: boolean) => void }
  | { kind: "text"; title: string; label?: string; value: string; placeholder?: string; ok: string; resolve: (v: string | null) => void };

const useDialogs = create<{ req: Req | null; set: (r: Req | null) => void }>((set) => ({
  req: null,
  set: (req) => set({ req }),
}));

export function ask(
  title: string,
  opts: { message?: string; ok?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((resolve) =>
    useDialogs.getState().set({
      kind: "confirm",
      title,
      message: opts.message,
      ok: opts.ok ?? "OK",
      danger: opts.danger ?? /delete|remove|leave|clear|recycle/i.test(title + (opts.ok ?? "")),
      resolve,
    }),
  );
}

export function askText(
  title: string,
  opts: { label?: string; value?: string; placeholder?: string; ok?: string } = {},
): Promise<string | null> {
  return new Promise((resolve) =>
    useDialogs.getState().set({
      kind: "text",
      title,
      label: opts.label,
      value: opts.value ?? "",
      placeholder: opts.placeholder,
      ok: opts.ok ?? "Save",
      resolve,
    }),
  );
}

/** Mount once at the app root. */
export function DialogHost() {
  const { req, set } = useDialogs();
  const [text, setText] = useState("");
  const okBtn = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (req?.kind === "text") setText(req.value);
    // Focus after the click that opened the dialog has finished, or that click
    // pulls focus back to the page.
    const t = setTimeout(() => (req?.kind === "text" ? input.current?.select() : okBtn.current?.focus()), 30);
    return () => clearTimeout(t);
  }, [req]);
  if (!req) return null;

  const done = (v: boolean) => {
    set(null);
    if (req.kind === "confirm") req.resolve(v);
    else req.resolve(v && text.trim() ? text.trim() : null);
  };

  return (
    <Modal title={req.title} onClose={() => done(false)} narrow>
      <form
        className="col"
        onSubmit={(e) => {
          e.preventDefault();
          done(true);
        }}
      >
        {req.kind === "confirm" && req.message && <p className="muted" style={{ margin: 0 }}>{req.message}</p>}
        {req.kind === "text" && (
          <label className="field">
            {req.label}
            <input
              className="input"
              ref={input}
              autoFocus
              value={text}
              placeholder={req.placeholder}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={() => done(false)}>
            Cancel
          </button>
          <button
            ref={okBtn}
            type="submit"
            className={"btn " + (req.kind === "confirm" && req.danger ? "danger" : "primary")}
            disabled={req.kind === "text" && !text.trim()}
          >
            {req.ok}
          </button>
        </div>
      </form>
    </Modal>
  );
}
