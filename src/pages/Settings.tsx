import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { open } from "@tauri-apps/plugin-dialog";
import { Topbar } from "../components/ui";
import { native, type Settings as S } from "../lib/native";
import { getConfig, setConfig } from "../lib/supabase";
import { checkForUpdate, type PendingUpdate } from "../lib/updater";
import { useApp } from "../lib/store";

const ENCODERS: Record<string, string> = {
  auto: "Auto (best GPU encoder)",
  nvenc: "NVIDIA NVENC",
  amf: "AMD AMF",
  qsv: "Intel Quick Sync",
  cpu: "CPU x264 (not recommended while gaming)",
};

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <span>
        {label}
        {hint && <div className="small muted">{hint}</div>}
      </span>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Captures a key combo in Tauri accelerator format, e.g. "Shift+F8". */
function HotkeyInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <button
      className="btn"
      style={{ minWidth: 140, justifyContent: "center" }}
      onClick={() => setListening(true)}
      onKeyDown={(e) => {
        if (!listening) return;
        e.preventDefault();
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
        if (e.key === "Escape") return setListening(false);
        const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
        const key = e.code.replace(/^Key/, "").replace(/^Digit/, "");
        onChange([...mods, key].join("+"));
        setListening(false);
      }}
      onBlur={() => setListening(false)}
    >
      {listening ? "Press a key..." : <span className="kbd">{value}</span>}
    </button>
  );
}

export default function Settings({ onUpdate }: { onUpdate: (u: PendingUpdate | null) => void }) {
  const { showToast } = useApp();
  const [s, setS] = useState<S | null>(null);
  const [version, setVersion] = useState("");
  const [probing, setProbing] = useState(false);
  const cfg = getConfig();
  const [sbUrl, setSbUrl] = useState(cfg?.url ?? "");
  const [sbKey, setSbKey] = useState(cfg?.anonKey ?? "");

  useEffect(() => {
    native.getSettings().then(setS).catch(() => {});
    getVersion().then(setVersion).catch(() => {});
  }, []);

  if (!s) return <><Topbar title="Settings" /><div className="page muted">Loading...</div></>;

  const save = async (patch: Partial<S>) => {
    const next = { ...s, ...patch };
    setS(next);
    try {
      setS(await native.saveSettings(next));
    } catch (e) {
      showToast(String(e));
    }
  };

  const pickDir = async (key: "clipsDir" | "vodsDir") => {
    const d = await open({ directory: true, defaultPath: s[key] });
    if (typeof d === "string") save({ [key]: d });
  };

  const mbPerMin = Math.round((s.bitrateMbps * 60) / 8);

  return (
    <>
      <Topbar title="Settings">
        <span className="small muted">FiveStack {version}</span>
        <button
          className="btn"
          onClick={async () => {
            try {
              const u = await checkForUpdate();
              onUpdate(u);
              showToast(u ? `Version ${u.version} is available` : "You're on the latest version");
            } catch (e) {
              showToast(`Couldn't check for updates: ${e}`);
            }
          }}
        >
          Check for updates
        </button>
      </Topbar>
      <div className="page">
        <div className="settings-grid">
          <div className="card col">
            <strong>Clipping</strong>
            <div className="switch">
              <span>Clip hotkey</span>
              <HotkeyInput value={s.clipHotkey} onChange={(v) => save({ clipHotkey: v })} />
            </div>
            <div className="switch">
              <span>VOD start/stop hotkey</span>
              <HotkeyInput value={s.vodHotkey} onChange={(v) => save({ vodHotkey: v })} />
            </div>
            <label className="field">
              Clip length: {s.replaySeconds} seconds
              <input type="range" min={10} max={120} step={5} value={s.replaySeconds} onChange={(e) => setS({ ...s, replaySeconds: Number(e.target.value) })} onPointerUp={() => save({})} />
            </label>
            <Toggle label="Start buffer when Valorant opens" value={s.autoReplay} onChange={(v) => save({ autoReplay: v })} />
            <Toggle label="Record full matches (VOD)" hint="Saves the whole session when you close Valorant" value={s.autoVod} onChange={(v) => save({ autoVod: v })} />
            <Toggle label="Beep when a clip is saved" hint="No overlay is ever shown in game" value={s.clipSound} onChange={(v) => save({ clipSound: v })} />
          </div>

          <div className="card col">
            <strong>Quality and performance</strong>
            <label className="field">
              Encoder
              <select className="input" value={s.encoder} onChange={(e) => save({ encoder: e.target.value as S["encoder"] })}>
                {Object.entries(ENCODERS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <div className="row small muted">
              <span className="grow">Detected: {s.detectedEncoder ? ENCODERS[s.detectedEncoder] : "not yet"}</span>
              <button
                className="btn small"
                disabled={probing}
                onClick={async () => {
                  setProbing(true);
                  try {
                    const e = await native.detectEncoder();
                    setS(await native.getSettings());
                    showToast(`Using ${ENCODERS[e] ?? e}`);
                  } catch (e) {
                    showToast(String(e));
                  }
                  setProbing(false);
                }}
              >
                {probing ? "Testing..." : "Test GPU encoder"}
              </button>
            </div>
            <div className="row">
              <label className="field grow">
                Frame rate
                <select className="input" value={s.fps} onChange={(e) => save({ fps: Number(e.target.value) })}>
                  {[30, 60, 120, 144].map((f) => (
                    <option key={f} value={f}>
                      {f} fps
                    </option>
                  ))}
                </select>
              </label>
              <label className="field grow">
                Bitrate
                <select className="input" value={s.bitrateMbps} onChange={(e) => save({ bitrateMbps: Number(e.target.value) })}>
                  {[8, 12, 15, 20, 30, 40, 50].map((b) => (
                    <option key={b} value={b}>
                      {b} Mbps
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Monitor
                <select className="input" value={s.monitor} onChange={(e) => save({ monitor: Number(e.target.value) })}>
                  {[0, 1, 2, 3].map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? "Main" : `#${m + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <span className="small muted">
              About {mbPerMin} MB per minute of VOD. Capture and encoding run on your GPU's video encoder chip, not the part that renders the game, so FPS stays the same.
            </span>
          </div>

          <div className="card col">
            <strong>Audio</strong>
            <Toggle label="Game and desktop audio" value={s.recordSystemAudio} onChange={(v) => save({ recordSystemAudio: v })} />
            <Toggle label="Microphone" hint="Your default Windows mic" value={s.recordMic} onChange={(v) => save({ recordMic: v })} />
          </div>

          <div className="card col">
            <strong>Folders</strong>
            <label className="field">
              Clips
              <div className="row">
                <input className="input grow" readOnly value={s.clipsDir} />
                <button className="btn" onClick={() => pickDir("clipsDir")}>
                  Change
                </button>
              </div>
            </label>
            <label className="field">
              VODs
              <div className="row">
                <input className="input grow" readOnly value={s.vodsDir} />
                <button className="btn" onClick={() => pickDir("vodsDir")}>
                  Change
                </button>
              </div>
            </label>
          </div>

          <div className="card col">
            <strong>App</strong>
            <Toggle label="Start with Windows" hint="Starts hidden in the tray" value={s.launchOnStartup} onChange={(v) => save({ launchOnStartup: v })} />
            <Toggle
              label="Keep running in the tray when closed"
              hint="Needed for hotkeys and auto-recording. Closing the window frees its memory."
              value={s.runInBackground}
              onChange={(v) => save({ runInBackground: v })}
            />
          </div>

          <div className="card col">
            <strong>Sharing server (Supabase)</strong>
            <span className="small muted">
              {import.meta.env.VITE_SUPABASE_URL ? "Built in. Only change this if you run your own." : "Paste the Project URL and anon key from your Supabase project."}
            </span>
            <label className="field">
              Project URL
              <input className="input" value={sbUrl} onChange={(e) => setSbUrl(e.target.value)} placeholder="https://xxxx.supabase.co" />
            </label>
            <label className="field">
              Anon (public) key
              <input className="input" value={sbKey} onChange={(e) => setSbKey(e.target.value)} />
            </label>
            <div className="row">
              <button className="btn" disabled={!sbUrl.startsWith("https://") || !sbKey} onClick={() => setConfig({ url: sbUrl.trim(), anonKey: sbKey.trim() })}>
                Save and reload
              </button>
              {localStorage.getItem("fs.supabase") && (
                <button className="btn ghost" onClick={() => setConfig(null)}>
                  Reset to built-in
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
