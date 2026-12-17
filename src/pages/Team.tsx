import { useCallback, useEffect, useState } from "react";
import { Copy, Crown, LogOut, RefreshCw, UserMinus } from "lucide-react";
import { Topbar } from "../components/ui";
import { sb, getConfig } from "../lib/supabase";
import { useApp, type Team as TeamT } from "../lib/store";

export default function Team() {
  const { session } = useApp();
  if (!getConfig())
    return (
      <>
        <Topbar title="Team" />
        <div className="page">
          <div className="empty">
            <strong>Sharing isn't set up yet</strong>
            <span>Add your Supabase URL and key in Settings (see the setup guide in the repo).</span>
          </div>
        </div>
      </>
    );
  return (
    <>
      <Topbar title="Team">{session && <SignOut />}</Topbar>
      <div className="page">{session ? <Teams /> : <Auth />}</div>
    </>
  );
}

function SignOut() {
  return (
    <button className="btn ghost" onClick={() => sb()!.auth.signOut()}>
      <LogOut size={15} /> Sign out
    </button>
  );
}

function Auth() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    const c = sb()!;
    const { data, error } =
      mode === "in"
        ? await c.auth.signInWithPassword({ email, password })
        : await c.auth.signUp({ email, password, options: { data: { username: username || email.split("@")[0] } } });
    setBusy(false);
    if (error) return setMsg(error.message);
    if (mode === "up" && !data.session) setMsg("Check your email to confirm your account, then sign in here.");
  };

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto" }}>
      <div className="col">
        <h2 style={{ margin: 0 }}>{mode === "in" ? "Sign in" : "Create account"}</h2>
        <span className="muted small">An account lets you share clips, plans and lineups with your stack.</span>
        {mode === "up" && (
          <label className="field">
            Name your team sees
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
        )}
        <label className="field">
          Email
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          Password
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
        </label>
        {msg && <span className="small err">{msg}</span>}
        <button className="btn primary" disabled={busy || !email || password.length < 6} onClick={submit}>
          {mode === "in" ? "Sign in" : "Create account"}
        </button>
        <button className="btn ghost" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}

interface Member {
  user_id: string;
  role: string;
}

function Teams() {
  const { session, teams, profiles, refreshTeams, setSpace, space, showToast } = useApp();
  const me = session!.user.id;
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [members, setMembers] = useState<Record<string, Member[]>>({});
  const [profile, setProfile] = useState({ username: "", riot_id: "" });

  useEffect(() => {
    const p = profiles[me];
    if (p) setProfile({ username: p.username, riot_id: p.riot_id ?? "" });
  }, [profiles, me]);

  const loadMembers = useCallback(async () => {
    if (!teams.length) return;
    const { data } = await sb()!.from("team_members").select("team_id,user_id,role").in("team_id", teams.map((t) => t.id));
    const by: Record<string, Member[]> = {};
    for (const m of data ?? []) (by[m.team_id] ??= []).push(m);
    setMembers(by);
  }, [teams]);
  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const rpc = async (fn: string, args: object, ok: string) => {
    const { data, error } = await sb()!.rpc(fn, args);
    if (error) return showToast(error.message);
    showToast(ok);
    await refreshTeams();
    return data;
  };

  return (
    <div className="col" style={{ gap: 18, maxWidth: 900 }}>
      <div className="card col">
        <strong>Your profile</strong>
        <div className="row">
          <label className="field grow">
            Name
            <input className="input" value={profile.username} onChange={(e) => setProfile({ ...profile, username: e.target.value })} />
          </label>
          <label className="field grow">
            Riot ID
            <input className="input" placeholder="name#tag" value={profile.riot_id} onChange={(e) => setProfile({ ...profile, riot_id: e.target.value })} />
          </label>
          <button
            className="btn"
            style={{ alignSelf: "end" }}
            onClick={async () => {
              const { error } = await sb()!.from("profiles").update({ username: profile.username, riot_id: profile.riot_id || null }).eq("id", me);
              showToast(error ? error.message : "Saved");
              refreshTeams();
            }}
          >
            Save
          </button>
        </div>
      </div>

      <div className="row" style={{ alignItems: "stretch" }}>
        <div className="card col grow">
          <strong>Make a team</strong>
          <span className="small muted">You get an invite code to send your stack.</span>
          <div className="row">
            <input className="input grow" placeholder="Team name" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              className="btn primary"
              disabled={!name.trim()}
              onClick={async () => {
                const t = (await rpc("create_team", { team_name: name.trim() }, "Team created")) as TeamT | undefined;
                if (t) setSpace(t.id);
                setName("");
              }}
            >
              Create
            </button>
          </div>
        </div>
        <div className="card col grow">
          <strong>Join a team</strong>
          <span className="small muted">Paste the invite code a friend sent you.</span>
          <div className="row">
            <input className="input grow" placeholder="ABCD1234" value={code} onChange={(e) => setCode(e.target.value)} />
            <button
              className="btn primary"
              disabled={!code.trim()}
              onClick={async () => {
                const t = (await rpc("join_team", { code: code.trim() }, "Joined!")) as TeamT | undefined;
                if (t) setSpace(t.id);
                setCode("");
              }}
            >
              Join
            </button>
          </div>
        </div>
      </div>

      {teams.map((t) => {
        const owner = t.owner_id === me;
        const list = members[t.id] ?? [];
        return (
          <div className="card col" key={t.id}>
            <div className="row">
              <strong className="grow" style={{ fontSize: 16 }}>
                {t.name}
              </strong>
              {space === t.id ? <span className="pill ok">Active</span> : <button className="btn small" onClick={() => setSpace(t.id)}>Work in this team</button>}
            </div>
            <div className="row">
              <span className="muted">Invite code</span>
              <span className="kbd" style={{ fontSize: 15, letterSpacing: 2 }}>
                {t.invite_code}
              </span>
              <button
                className="btn small"
                onClick={() => {
                  navigator.clipboard.writeText(t.invite_code);
                  showToast("Copied. Send it to your stack.");
                }}
              >
                <Copy size={13} /> Copy
              </button>
              {owner && (
                <button className="btn small" title="Old code stops working" onClick={() => rpc("regenerate_invite", { t: t.id }, "New code made")}>
                  <RefreshCw size={13} /> New code
                </button>
              )}
              <span className="small muted">{list.length}/5 players</span>
            </div>
            <div className="col" style={{ gap: 4 }}>
              {list.map((m) => (
                <div className="row" key={m.user_id}>
                  {m.role === "owner" ? <Crown size={14} color="#f5b942" /> : <span style={{ width: 14 }} />}
                  <span className="grow">
                    {profiles[m.user_id]?.username ?? "player"}
                    {profiles[m.user_id]?.riot_id && <span className="muted small"> {profiles[m.user_id]?.riot_id}</span>}
                    {m.user_id === me && <span className="muted small"> (you)</span>}
                  </span>
                  {owner && m.user_id !== me && (
                    <button
                      className="btn small ghost"
                      onClick={async () => {
                        if (!confirm("Remove this player from the team?")) return;
                        await sb()!.from("team_members").delete().eq("team_id", t.id).eq("user_id", m.user_id);
                        loadMembers();
                      }}
                    >
                      <UserMinus size={13} /> Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
            {!owner && (
              <div>
                <button
                  className="btn small danger"
                  onClick={async () => {
                    if (!confirm(`Leave ${t.name}?`)) return;
                    await sb()!.from("team_members").delete().eq("team_id", t.id).eq("user_id", me);
                    refreshTeams();
                  }}
                >
                  Leave team
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
