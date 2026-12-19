import { DialogHost } from "./components/dialogs";
import { useEffect, useState } from "react";
import { Clapperboard, Crosshair, Film, Map, Settings as Cog, Users } from "lucide-react";
import { useApp } from "./lib/store";
import { native, onEvent, isTauri, type RecorderStatus } from "./lib/native";
import { checkForUpdate, type PendingUpdate } from "./lib/updater";
import Clips from "./pages/Clips";
import Vods from "./pages/Vods";
import Planner from "./pages/Planner";
import Lineups from "./pages/Lineups";
import Team from "./pages/Team";
import SettingsPage from "./pages/Settings";

type Page = "clips" | "vods" | "planner" | "lineups" | "team" | "settings";

const NAV: { id: Page; label: string; icon: typeof Film }[] = [
  { id: "clips", label: "Clips", icon: Clapperboard },
  { id: "vods", label: "VODs & review", icon: Film },
  { id: "planner", label: "Strat planner", icon: Map },
  { id: "lineups", label: "Lineups", icon: Crosshair },
  { id: "team", label: "Team", icon: Users },
  { id: "settings", label: "Settings", icon: Cog },
];

export default function App() {
  const [page, setPage] = useState<Page>((localStorage.getItem("fs.page") as Page) || "clips");
  const { me, teams, space, setSpace, toast, loadGameData, showToast, refreshTeams, refreshNames } = useApp();
  const [status, setStatus] = useState<RecorderStatus | null>(null);
  const [update, setUpdate] = useState<PendingUpdate | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    localStorage.setItem("fs.page", page);
  }, [page]);

  useEffect(() => {
    loadGameData();
    refreshTeams();
    const offs = [
      onEvent("peers-changed", () => refreshTeams()),
      onEvent<{ collection: string }>("db-changed", (c) => c.collection === "member" && refreshNames()),
    ];
    return () => offs.forEach((o) => o());
  }, [loadGameData, refreshTeams, refreshNames]);

  useEffect(() => {
    if (!isTauri()) return;
    native.getStatus().then(setStatus).catch(() => {});
    const offs = [
      onEvent<RecorderStatus>("recorder-status", setStatus),
      onEvent<string>("clip-saved", () => showToast("Clip saved")),
      onEvent<string>("clip-error", (m) => showToast(`Clip failed: ${m}`)),
      onEvent<string>("vod-saving", () => showToast("Saving your VOD...")),
      onEvent<string>("vod-saved", () => showToast("VOD saved")),
    ];
    checkForUpdate().then(setUpdate).catch(() => {});
    return () => offs.forEach((o) => o());
  }, [showToast]);

  const vodSince = status?.vodStartedAt ? new Date(status.vodStartedAt) : null;

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          FIVE<span>STACK</span>
        </div>
        {NAV.map((n) => (
          <button key={n.id} className={"nav" + (page === n.id ? " active" : "")} onClick={() => setPage(n.id)}>
            <n.icon size={17} /> {n.label}
          </button>
        ))}
        <div className="spacer" />
        <label className="field space-select">
          Working in
          <select className="input" value={space} onChange={(e) => setSpace(e.target.value)}>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {/* Count includes you, since you're online whenever the app is open. */}
                {!t.personal && ` (${t.online.filter((id) => id !== me).length + 1} online)`}
              </option>
            ))}
          </select>
        </label>
        <div className="col small muted" style={{ padding: "0 6px", gap: 6 }}>
          {status?.gameRunning && <span className="pill ok">Valorant running</span>}
          {status?.buffering ? (
            <span className="pill live">Replay buffer ({status.encoder ?? "gpu"})</span>
          ) : (
            <span className="pill" title={status?.lastError ?? undefined}>
              {status?.lastError ? "Capture stopped (see Clips)" : "Buffer off"}
            </span>
          )}
          {vodSince && <span className="pill live">VOD rec since {vodSince.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>}
        </div>
      </aside>
      <div className="main">
        {update && (
          <div className="banner">
            <span className="grow">FiveStack {update.version} is ready to install.</span>
            <button
              className="btn primary small"
              disabled={updating}
              onClick={async () => {
                setUpdating(true);
                try {
                  await update.install();
                } catch (e) {
                  showToast(`Update failed: ${e}`);
                  setUpdating(false);
                }
              }}
            >
              {updating ? "Installing..." : "Install and restart"}
            </button>
            <button className="btn ghost small" onClick={() => setUpdate(null)}>
              Later
            </button>
          </div>
        )}
        {page === "clips" && <Clips status={status} setStatus={setStatus} />}
        {page === "vods" && <Vods status={status} setStatus={setStatus} />}
        {page === "planner" && <Planner />}
        {page === "lineups" && <Lineups />}
        {page === "team" && <Team />}
        {page === "settings" && <SettingsPage onUpdate={setUpdate} />}
      </div>
      {toast && <div className="toast">{toast}</div>}
      <DialogHost />
    </div>
  );
}
