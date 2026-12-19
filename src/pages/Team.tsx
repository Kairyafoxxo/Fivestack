import { ask } from "../components/dialogs";
import { useEffect, useState } from "react";
import { Copy, Crown, Wifi, WifiOff } from "lucide-react";
import { Topbar } from "../components/ui";
import { db, p2p, type TeamInfo } from "../lib/db";
import { native } from "../lib/native";
import { useApp } from "../lib/store";

interface Member {
  id: string;
  name: string;
  owner?: boolean;
}

export default function Team() {
  const { teams, refreshTeams, setSpace, showToast } = useApp();
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    native.getSettings().then((s) => (setName(s.displayName), setSavedName(s.displayName))).catch(() => {});
  }, []);

  const needsName = !savedName.trim();

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      showToast(String(e));
    }
    setBusy(false);
  };

  return (
    <>
      <Topbar title="Team" />
      <div className="page">
        <div className="col" style={{ gap: 18, maxWidth: 900 }}>
          <div className="card col">
            <strong>Your name</strong>
            <span className="small muted">What your stack sees next to your plans, lineups and notes. No account needed.</span>
            <div className="row">
              <input className="input grow" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kairya" />
              <button
                className="btn"
                disabled={!name.trim() || name === savedName}
                onClick={() =>
                  run(async () => {
                    await p2p.setName(name);
                    setSavedName(name.trim());
                    showToast("Saved");
                  })
                }
              >
                Save
              </button>
            </div>
          </div>

          <div className="row" style={{ alignItems: "stretch", opacity: needsName ? 0.5 : 1, pointerEvents: needsName ? "none" : undefined }}>
            <div className="card col grow">
              <strong>Make a team</strong>
              <span className="small muted">You get an invite code to send your stack.</span>
              <div className="row">
                <input className="input grow" placeholder="Team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
                <button
                  className="btn primary"
                  disabled={!teamName.trim() || busy}
                  onClick={() =>
                    run(async () => {
                      const id = await p2p.create(teamName.trim());
                      setTeamName("");
                      await refreshTeams();
                      setSpace(id);
                      showToast("Team created. Copy the invite code below.");
                    })
                  }
                >
                  Create
                </button>
              </div>
            </div>
            <div className="card col grow">
              <strong>Join a team</strong>
              <span className="small muted">Paste the invite code a friend sent you.</span>
              <div className="row">
                <input className="input grow" placeholder="FS-..." value={code} onChange={(e) => setCode(e.target.value)} />
                <button
                  className="btn primary"
                  disabled={!code.trim() || busy}
                  onClick={() =>
                    run(async () => {
                      const id = await p2p.join(code.trim());
                      setCode("");
                      await refreshTeams();
                      setSpace(id);
                      showToast("Joined! Everything syncs as soon as a teammate is online.");
                    })
                  }
                >
                  Join
                </button>
              </div>
            </div>
          </div>
          {needsName && <span className="small muted">Set your name first.</span>}

          {teams
            .filter((t) => !t.personal)
            .map((t) => (
              <TeamCard key={t.id} team={t} />
            ))}

          <div className="card col small muted">
            <strong style={{ color: "var(--text)" }}>How sharing works</strong>
            <span>
              There's no server. Every teammate keeps a full copy of the team's plans, lineups, folders, notes and screenshots, and your apps sync directly with each other whenever two of you are online. Edits show up live.
            </span>
            <span>
              Want it always available? Leave FiveStack running in the tray on a PC that stays on (Settings, Start with Windows). It keeps everyone in sync even when the rest of you are offline.
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

function TeamCard({ team }: { team: TeamInfo }) {
  const { me, space, setSpace, refreshTeams, showToast } = useApp();
  const [members, setMembers] = useState<Member[]>([]);

  useEffect(() => {
    db.list<{ name: string; owner?: boolean }>(team.id, "member").then((rows) =>
      setMembers(rows.map((r) => ({ id: r.id, ...r.value })).sort((a, b) => a.name.localeCompare(b.name))),
    );
  }, [team.id, team.online.length]);

  return (
    <div className="card col">
      <div className="row">
        <strong className="grow" style={{ fontSize: 16 }}>
          {team.name}
        </strong>
        {space === team.id ? (
          <span className="pill ok">Active</span>
        ) : (
          <button className="btn small" onClick={() => setSpace(team.id)}>
            Work in this team
          </button>
        )}
        <button
          className="btn small primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(await p2p.invite(team.id));
              showToast("Invite code copied. Send it to your stack (Discord works).");
            } catch (e) {
              showToast(String(e));
            }
          }}
        >
          <Copy size={13} /> Copy invite code
        </button>
      </div>
      <div className="col" style={{ gap: 4 }}>
        {members.map((m) => {
          const online = m.id === me || team.online.includes(m.id);
          return (
            <div className="row" key={m.id}>
              {online ? <Wifi size={14} color="var(--ok)" /> : <WifiOff size={14} className="muted" />}
              <span className="grow">
                {m.name}
                {m.id === me && <span className="muted small"> (you)</span>}
              </span>
              {m.owner && <Crown size={14} color="#f5b942" />}
            </div>
          );
        })}
      </div>
      <div>
        <button
          className="btn small danger"
          onClick={async () => {
            if (!(await ask(`Leave ${team.name}?`, { message: "Your copy of its plans and lineups is removed from this PC.", ok: "Leave team" }))) return;
            try {
              await p2p.leave(team.id);
              await refreshTeams();
            } catch (e) {
              showToast(String(e));
            }
          }}
        >
          Leave team
        </button>
      </div>
    </div>
  );
}
