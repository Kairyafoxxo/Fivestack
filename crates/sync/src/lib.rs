//! Peer-to-peer team sync. No server, no accounts.
//!
//! Every teammate keeps a full copy of the team's data (plans, lineups, folders,
//! reviews, notes, screenshots) on disk. When two teammates are online at the
//! same time their apps connect directly with iroh (QUIC, encrypted, with NAT
//! hole punching and a relay fallback) and exchange whatever the other is
//! missing. Edits are pushed live while connected.
//!
//! Conflict rule: last writer wins per record (timestamp, then author id).
//! An invite is a "ticket": team id + name + team secret + the inviter's id.

use data_encoding::{BASE32_NOPAD, BASE64, HEXLOWER};
use iroh::endpoint::{presets, Connection};
use iroh::{Endpoint, EndpointId, SecretKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, Mutex};

const ALPN: &[u8] = b"fivestack/sync/1";
const MAX_FRAME: usize = 32 * 1024 * 1024;
pub const PERSONAL: &str = "personal";

// ------------------------------------------------------------------ data

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub collection: String,
    pub id: String,
    /// `null` means deleted (a tombstone, kept so deletes sync too).
    pub value: Value,
    pub ts: u64,
    pub author: String,
}

impl Record {
    fn newer_than(&self, other: &Record) -> bool {
        (self.ts, &self.author) > (other.ts, &other.author)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TeamMeta {
    pub id: String,
    pub name: String,
    /// Hex secret shared through the invite. Proves membership when connecting.
    pub secret: String,
}

#[derive(Default, Serialize, Deserialize)]
struct TeamFile {
    meta: Option<TeamMeta>,
    records: Vec<Record>,
}

struct Team {
    meta: TeamMeta,
    records: HashMap<(String, String), Record>,
    path: PathBuf,
}

impl Team {
    fn save(&self) {
        let file = TeamFile { meta: Some(self.meta.clone()), records: self.records.values().cloned().collect() };
        if let Ok(json) = serde_json::to_vec(&file) {
            let tmp = self.path.with_extension("tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(tmp, &self.path);
            }
        }
    }

    fn proof(&self) -> String {
        proof(&self.meta)
    }

    /// Merge a record; returns true if it changed anything.
    fn merge(&mut self, r: Record) -> bool {
        let key = (r.collection.clone(), r.id.clone());
        match self.records.get(&key) {
            Some(cur) if !r.newer_than(cur) => false,
            _ => {
                self.records.insert(key, r);
                true
            }
        }
    }
}

fn proof(meta: &TeamMeta) -> String {
    let mut h = Sha256::new();
    h.update(b"fivestack-team-proof");
    h.update(meta.id.as_bytes());
    h.update(meta.secret.as_bytes());
    HEXLOWER.encode(&h.finalize())
}

fn random_hex(n: usize) -> String {
    // SecretKey::generate uses the OS CSPRNG; reuse it as a random source.
    let bytes = SecretKey::generate().to_bytes();
    HEXLOWER.encode(&bytes[..n.min(32)])
}

#[derive(Serialize, Deserialize)]
struct Ticket {
    t: String,
    n: String,
    s: String,
    e: String,
    /// Inviter's direct addresses (LAN/public), as hints alongside relay discovery.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    a: Vec<String>,
    /// Inviter's display name, so the new member sees it before the first sync.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    m: String,
}

// ------------------------------------------------------------------ wire

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Msg {
    Hello { team: String, proof: String },
    Welcome,
    /// What I have: (collection, id, ts, author) for every record.
    Summary { have: Vec<(String, String, u64, String)> },
    /// Records the other side is missing. Blob bytes travel in `blobs`.
    Records { records: Vec<Record>, blobs: Vec<(String, String)> },
}

async fn send(stream: &mut iroh::endpoint::SendStream, m: &Msg) -> anyhow::Result<()> {
    let body = serde_json::to_vec(m)?;
    anyhow::ensure!(body.len() < MAX_FRAME, "message too large");
    stream.write_all(&(body.len() as u32).to_be_bytes()).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    stream.write_all(&body).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    Ok(())
}

async fn recv(stream: &mut iroh::endpoint::RecvStream) -> anyhow::Result<Msg> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    let len = u32::from_be_bytes(len) as usize;
    anyhow::ensure!(len < MAX_FRAME, "frame too large");
    let mut buf = vec![0u8; len];
    stream.read_exact(&mut buf).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    Ok(serde_json::from_slice(&buf)?)
}

// ------------------------------------------------------------------ hub

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamInfo {
    pub id: String,
    pub name: String,
    pub personal: bool,
    pub online: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub team: String,
    pub collection: String,
    pub id: String,
}

struct Session {
    peer: String,
    tx: mpsc::UnboundedSender<Vec<Record>>,
}

/// Called when data or peers change: ("db-changed", payload) / ("peers-changed", null).
pub type EmitFn = Arc<dyn Fn(&str, Value) + Send + Sync>;

pub struct Hub {
    emit: EmitFn,
    dir: PathBuf,
    me: String,
    endpoint: Mutex<Option<Endpoint>>,
    secret: SecretKey,
    teams: Mutex<HashMap<String, Team>>,
    sessions: Mutex<HashMap<String, Vec<Session>>>,
    clock: std::sync::Mutex<u64>,
    /// Known direct addresses per peer (from invites and member records).
    hints: std::sync::Mutex<HashMap<String, Vec<String>>>,
    net: std::sync::Mutex<NetStatus>,
}

/// What the app shows about this PC's connection, for troubleshooting.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetStatus {
    /// The P2P endpoint is up.
    pub started: bool,
    /// Connected to a relay server, so teammates on other networks can reach us.
    pub online: bool,
    pub relay: Option<String>,
    pub error: Option<String>,
    /// Last reason we couldn't reach a teammate, by their id.
    pub peers: HashMap<String, String>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl Hub {
    pub fn new(emit: EmitFn, dir: PathBuf) -> Arc<Self> {
        let _ = std::fs::create_dir_all(dir.join("teams"));
        let _ = std::fs::create_dir_all(dir.join("blobs"));
        let key_path = dir.join("node.key");
        let secret = std::fs::read_to_string(&key_path)
            .ok()
            .and_then(|s| HEXLOWER.decode(s.trim().as_bytes()).ok())
            .and_then(|b| <[u8; 32]>::try_from(b).ok())
            .map(|b| SecretKey::from_bytes(&b))
            .unwrap_or_else(|| {
                let k = SecretKey::generate();
                let _ = std::fs::write(&key_path, HEXLOWER.encode(&k.to_bytes()));
                k
            });
        let me = secret.public().to_string();

        let mut teams = HashMap::new();
        if let Ok(rd) = std::fs::read_dir(dir.join("teams")) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|x| x.to_str()) != Some("json") {
                    continue;
                }
                if let Some(meta_file) = std::fs::read(&p).ok().and_then(|b| serde_json::from_slice::<TeamFile>(&b).ok()) {
                    if let Some(meta) = meta_file.meta {
                        let records = meta_file
                            .records
                            .into_iter()
                            .map(|r| ((r.collection.clone(), r.id.clone()), r))
                            .collect();
                        teams.insert(meta.id.clone(), Team { meta, records, path: p });
                    }
                }
            }
        }
        if !teams.contains_key(PERSONAL) {
            let meta = TeamMeta { id: PERSONAL.into(), name: "Just me".into(), secret: String::new() };
            let path = dir.join("teams").join("personal.json");
            teams.insert(PERSONAL.into(), Team { meta, records: HashMap::new(), path });
        }

        Arc::new(Self {
            emit,
            dir,
            me,
            endpoint: Mutex::new(None),
            secret,
            teams: Mutex::new(teams),
            sessions: Mutex::new(HashMap::new()),
            clock: std::sync::Mutex::new(0),
            hints: std::sync::Mutex::new(HashMap::new()),
            net: std::sync::Mutex::new(NetStatus::default()),
        })
    }

    pub fn me(&self) -> &str {
        &self.me
    }

    pub fn blob_dir(&self) -> PathBuf {
        self.dir.join("blobs")
    }

    fn tick(&self) -> u64 {
        let mut c = self.clock.lock().unwrap();
        *c = (*c + 1).max(now_ms());
        *c
    }

    /// Run networking forever: accept incoming peers and keep dialing teammates.
    /// Must be spawned on a tokio runtime.
    pub async fn run(self: Arc<Self>) {
        let hub = self;
        {
            let ep = match Endpoint::builder(presets::N0)
                .secret_key(hub.secret.clone())
                .alpns(vec![ALPN.to_vec()])
                .bind()
                .await
            {
                Ok(ep) => ep,
                Err(e) => {
                    log::warn!("p2p endpoint failed: {e}");
                    hub.net.lock().unwrap().error = Some(format!("Couldn't start networking: {e}"));
                    hub.emit_peers().await;
                    return;
                }
            };
            *hub.endpoint.lock().await = Some(ep.clone());
            hub.net.lock().unwrap().started = true;
            {
                // Note when we're reachable through a relay (needed across the internet).
                let hub = hub.clone();
                let ep = ep.clone();
                tokio::spawn(async move {
                    if tokio::time::timeout(Duration::from_secs(30), ep.online()).await.is_err() {
                        hub.net.lock().unwrap().error =
                            Some("Can't reach the relay servers. A firewall or antivirus may be blocking FiveStack.".into());
                    }
                    ep.online().await;
                    {
                        let mut n = hub.net.lock().unwrap();
                        n.online = true;
                        n.error = None;
                        n.relay = ep.addr().relay_urls().next().map(|u| u.to_string());
                    }
                    hub.publish_addrs(&ep).await;
                    hub.emit_peers().await;
                });
            }
            // Share our direct addresses with teammates so LAN peers connect
            // straight away, even without the relay/discovery service.
            tokio::time::sleep(Duration::from_secs(2)).await;
            hub.publish_addrs(&ep).await;

            // Accept loop.
            let acc = hub.clone();
            let ep2 = ep.clone();
            tokio::spawn(async move {
                while let Some(incoming) = ep2.accept().await {
                    let hub = acc.clone();
                    tokio::spawn(async move {
                        if let Ok(conn) = async { incoming.await.map_err(|e| anyhow::anyhow!("{e}")) }.await {
                            if let Err(e) = hub.serve(conn).await {
                                log::debug!("incoming session ended: {e}");
                            }
                        }
                    });
                }
            });

            // Dial loop: every 20 s, connect to teammates we aren't connected to.
            loop {
                hub.publish_addrs(&ep).await;
                hub.dial_all(&ep).await;
                tokio::time::sleep(Duration::from_secs(20)).await;
            }
        }
    }

    /// Our addresses as strings: direct IP:port, plus "relay:<url>" for our relay.
    fn my_addrs(ep: &Endpoint) -> Vec<String> {
        let a = ep.addr();
        // FIVESTACK_RELAY_ONLY=1 leaves out direct IPs (used by CI to test the relay path).
        let relay_only = std::env::var_os("FIVESTACK_RELAY_ONLY").is_some();
        let mut v: Vec<String> = if relay_only { vec![] } else { a.ip_addrs().map(|a| a.to_string()).collect() };
        v.extend(a.relay_urls().map(|u| format!("relay:{u}")));
        v
    }

    async fn publish_addrs(&self, ep: &Endpoint) {
        let addrs = Self::my_addrs(ep);
        let ids: Vec<String> = self.teams.lock().await.keys().filter(|k| *k != PERSONAL).cloned().collect();
        for team in ids {
            let cur = {
                let teams = self.teams.lock().await;
                teams.get(&team).and_then(|t| t.records.get(&("member".to_string(), self.me.clone())).cloned())
            };
            let Some(cur) = cur else { continue };
            if cur.value.is_null() || cur.value.get("addrs") == Some(&serde_json::json!(addrs)) {
                continue;
            }
            let mut v = cur.value.clone();
            v["addrs"] = serde_json::json!(addrs);
            let _ = self.put(&team, "member", &self.me.clone(), v).await;
        }
    }

    fn peer_addr(&self, id: EndpointId, extra: &Value) -> iroh::EndpointAddr {
        let mut addr = iroh::EndpointAddr::new(id);
        let mut all: Vec<String> = self.hints.lock().unwrap().get(&id.to_string()).cloned().unwrap_or_default();
        if let Some(list) = extra.get("addrs").and_then(|a| a.as_array()) {
            all.extend(list.iter().filter_map(|x| x.as_str().map(String::from)));
        }
        for a in all {
            if let Some(url) = a.strip_prefix("relay:") {
                if let Ok(u) = iroh::RelayUrl::from_str(url) {
                    addr = addr.with_relay_url(u);
                }
            } else if let Ok(ip) = a.parse::<std::net::SocketAddr>() {
                addr = addr.with_ip_addr(ip);
            }
        }
        addr
    }

    async fn dial_all(self: &Arc<Self>, ep: &Endpoint) {
        let targets: Vec<(String, String, Value)> = {
            let teams = self.teams.lock().await;
            let sessions = self.sessions.lock().await;
            let mut v = Vec::new();
            for (tid, t) in teams.iter() {
                if tid == PERSONAL {
                    continue;
                }
                let connected: HashSet<&str> =
                    sessions.get(tid).map(|s| s.iter().map(|x| x.peer.as_str()).collect()).unwrap_or_default();
                for ((c, id), r) in &t.records {
                    if c == "member" && !r.value.is_null() && id != &self.me && !connected.contains(id.as_str()) {
                        v.push((tid.clone(), id.clone(), r.value.clone()));
                    }
                }
            }
            v
        };
        for (team, peer, member) in targets {
            let hub = self.clone();
            let ep = ep.clone();
            tokio::spawn(async move {
                let Ok(id) = EndpointId::from_str(&peer) else { return };
                let addr = hub.peer_addr(id, &member);
                let conn = match tokio::time::timeout(Duration::from_secs(15), ep.connect(addr, ALPN)).await {
                    Ok(Ok(c)) => c,
                    Ok(Err(e)) => return hub.peer_problem(&peer, format!("Couldn't connect: {e}")).await,
                    Err(_) => {
                        return hub
                            .peer_problem(&peer, "Not reachable right now (their app may be closed, or a firewall is blocking it).".into())
                            .await
                    }
                };
                hub.net.lock().unwrap().peers.remove(&peer);
                if let Err(e) = hub.dial(conn, &team).await {
                    log::debug!("outgoing session ended: {e}");
                    if e.to_string().contains("rejected") {
                        hub.peer_problem(&peer, "They don't recognize this team's invite. Ask them for a fresh invite code.".into()).await;
                    }
                }
            });
        }
    }

    async fn dial(self: &Arc<Self>, conn: Connection, team: &str) -> anyhow::Result<()> {
        let (mut tx, mut rx) = conn.open_bi().await.map_err(|e| anyhow::anyhow!("{e}"))?;
        let p = {
            let teams = self.teams.lock().await;
            teams.get(team).map(|t| t.proof()).ok_or_else(|| anyhow::anyhow!("unknown team"))?
        };
        send(&mut tx, &Msg::Hello { team: team.into(), proof: p }).await?;
        match recv(&mut rx).await? {
            Msg::Welcome => {}
            _ => anyhow::bail!("rejected"),
        }
        self.session(conn.remote_id().to_string(), team.to_string(), tx, rx).await
    }

    async fn serve(self: &Arc<Self>, conn: Connection) -> anyhow::Result<()> {
        let (mut tx, mut rx) = conn.accept_bi().await.map_err(|e| anyhow::anyhow!("{e}"))?;
        let Msg::Hello { team, proof } = recv(&mut rx).await? else { anyhow::bail!("expected hello") };
        let ok = {
            let teams = self.teams.lock().await;
            team != PERSONAL && teams.get(&team).map(|t| t.proof() == proof).unwrap_or(false)
        };
        if !ok {
            conn.close(1u32.into(), b"not a member");
            anyhow::bail!("bad proof");
        }
        send(&mut tx, &Msg::Welcome).await?;
        self.session(conn.remote_id().to_string(), team, tx, rx).await
    }

    /// Full two-way sync, then live updates until the connection drops.
    async fn session(
        self: &Arc<Self>,
        peer: String,
        team: String,
        mut tx: iroh::endpoint::SendStream,
        mut rx: iroh::endpoint::RecvStream,
    ) -> anyhow::Result<()> {
        let (live_tx, mut live_rx) = mpsc::unbounded_channel::<Vec<Record>>();
        self.sessions.lock().await.entry(team.clone()).or_default().push(Session { peer: peer.clone(), tx: live_tx });
        self.emit_peers().await;

        let summary = {
            let teams = self.teams.lock().await;
            let t = teams.get(&team).ok_or_else(|| anyhow::anyhow!("team gone"))?;
            t.records.values().map(|r| (r.collection.clone(), r.id.clone(), r.ts, r.author.clone())).collect()
        };
        send(&mut tx, &Msg::Summary { have: summary }).await?;

        let result: anyhow::Result<()> = async {
            loop {
                tokio::select! {
                    msg = recv(&mut rx) => match msg? {
                        Msg::Summary { have } => {
                            let out = self.missing_for(&team, have).await;
                            if !out.is_empty() {
                                let blobs = self.blobs_for(&out);
                                send(&mut tx, &Msg::Records { records: out, blobs }).await?;
                            }
                        }
                        Msg::Records { records, blobs } => {
                            for (hash, b64) in blobs {
                                self.write_blob(&hash, &b64);
                            }
                            self.apply(&team, records).await;
                        }
                        _ => {}
                    },
                    Some(records) = live_rx.recv() => {
                        let blobs = self.blobs_for(&records);
                        send(&mut tx, &Msg::Records { records, blobs }).await?;
                    }
                }
            }
        }
        .await;

        if let Some(list) = self.sessions.lock().await.get_mut(&team) {
            list.retain(|s| !s.tx.is_closed());
        }
        self.emit_peers().await;
        result
    }

    async fn missing_for(&self, team: &str, have: Vec<(String, String, u64, String)>) -> Vec<Record> {
        let theirs: HashMap<(String, String), (u64, String)> =
            have.into_iter().map(|(c, i, ts, a)| ((c, i), (ts, a))).collect();
        let teams = self.teams.lock().await;
        let Some(t) = teams.get(team) else { return vec![] };
        t.records
            .iter()
            .filter(|(k, r)| match theirs.get(*k) {
                Some((ts, a)) => (r.ts, &r.author) > (*ts, a),
                None => true,
            })
            .map(|(_, r)| r.clone())
            .collect()
    }

    fn blobs_for(&self, records: &[Record]) -> Vec<(String, String)> {
        records
            .iter()
            .filter(|r| r.collection == "blob" && !r.value.is_null())
            .filter_map(|r| {
                let bytes = std::fs::read(self.blob_dir().join(&r.id)).ok()?;
                Some((r.id.clone(), BASE64.encode(&bytes)))
            })
            .collect()
    }

    fn write_blob(&self, hash: &str, b64: &str) {
        let Ok(bytes) = BASE64.decode(b64.as_bytes()) else { return };
        // Content-addressed: only accept bytes that match their hash.
        if HEXLOWER.encode(&Sha256::digest(&bytes)) != hash.split('.').next().unwrap_or("") {
            return;
        }
        let _ = std::fs::write(self.blob_dir().join(hash), bytes);
    }

    async fn apply(&self, team: &str, records: Vec<Record>) {
        let mut changed = Vec::new();
        {
            let mut teams = self.teams.lock().await;
            let Some(t) = teams.get_mut(team) else { return };
            for r in records {
                // Keep our clock ahead of anything we've seen.
                {
                    let mut c = self.clock.lock().unwrap();
                    *c = (*c).max(r.ts);
                }
                let key = (r.collection.clone(), r.id.clone());
                if t.merge(r) {
                    changed.push(key);
                }
            }
            if !changed.is_empty() {
                t.save();
            }
        }
        for (collection, id) in changed {
            (self.emit)("db-changed", serde_json::to_value(Changed { team: team.into(), collection, id }).unwrap_or_default());
        }
    }

    async fn peer_problem(&self, peer: &str, msg: String) {
        log::info!("peer {peer}: {msg}");
        let changed = self.net.lock().unwrap().peers.insert(peer.to_string(), msg.clone()) != Some(msg);
        if changed {
            self.emit_peers().await;
        }
    }

    pub fn net(&self) -> NetStatus {
        self.net.lock().unwrap().clone()
    }

    async fn emit_peers(&self) {
        (self.emit)("peers-changed", Value::Null);
    }

    // -------------------------------------------------------------- API

    pub async fn teams(&self) -> Vec<TeamInfo> {
        let teams = self.teams.lock().await;
        let sessions = self.sessions.lock().await;
        let mut v: Vec<TeamInfo> = teams
            .values()
            .map(|t| {
                let mut online: Vec<String> = sessions
                    .get(&t.meta.id)
                    .map(|s| s.iter().filter(|x| !x.tx.is_closed()).map(|x| x.peer.clone()).collect())
                    .unwrap_or_default();
                online.sort();
                online.dedup();
                TeamInfo { id: t.meta.id.clone(), name: t.meta.name.clone(), personal: t.meta.id == PERSONAL, online }
            })
            .collect();
        v.sort_by(|a, b| b.personal.cmp(&a.personal).then(a.name.cmp(&b.name)));
        v
    }

    pub async fn list(&self, team: &str, collection: &str) -> Vec<Record> {
        let teams = self.teams.lock().await;
        teams
            .get(team)
            .map(|t| {
                t.records
                    .values()
                    .filter(|r| r.collection == collection && !r.value.is_null())
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }

    pub async fn put(&self, team: &str, collection: &str, id: &str, value: Value) -> anyhow::Result<Record> {
        let r = Record { collection: collection.into(), id: id.into(), value, ts: self.tick(), author: self.me.clone() };
        {
            let mut teams = self.teams.lock().await;
            let t = teams.get_mut(team).ok_or_else(|| anyhow::anyhow!("unknown team"))?;
            t.merge(r.clone());
            t.save();
        }
        if let Some(list) = self.sessions.lock().await.get(team) {
            for s in list {
                let _ = s.tx.send(vec![r.clone()]);
            }
        }
        (self.emit)(
            "db-changed",
            serde_json::to_value(Changed { team: team.into(), collection: collection.into(), id: id.into() }).unwrap_or_default(),
        );
        Ok(r)
    }

    pub async fn delete(&self, team: &str, collection: &str, id: &str) -> anyhow::Result<()> {
        self.put(team, collection, id, Value::Null).await.map(|_| ())
    }

    /// Store image bytes content-addressed and register them with the team.
    pub async fn put_blob(&self, team: &str, bytes: Vec<u8>, ext: &str) -> anyhow::Result<String> {
        anyhow::ensure!(bytes.len() < 8 * 1024 * 1024, "image too large (max 8 MB)");
        let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(5).collect();
        let hash = format!("{}.{}", HEXLOWER.encode(&Sha256::digest(&bytes)), ext);
        std::fs::write(self.blob_dir().join(&hash), &bytes)?;
        self.put(team, "blob", &hash, serde_json::json!({ "size": bytes.len() })).await?;
        Ok(hash)
    }

    pub async fn set_name(&self, name: &str) -> anyhow::Result<()> {
        let ids: Vec<String> = self.teams.lock().await.keys().cloned().collect();
        for id in ids {
            self.put(&id, "member", &self.me.clone(), serde_json::json!({ "name": name })).await?;
        }
        Ok(())
    }

    fn team_path(&self, id: &str) -> PathBuf {
        self.dir.join("teams").join(format!("{id}.json"))
    }

    pub async fn create_team(&self, name: &str, my_name: &str) -> anyhow::Result<String> {
        let meta = TeamMeta { id: random_hex(12), name: name.trim().into(), secret: random_hex(32) };
        let id = meta.id.clone();
        let t = Team { path: self.team_path(&id), meta, records: HashMap::new() };
        t.save();
        self.teams.lock().await.insert(id.clone(), t);
        self.put(&id, "team", "info", serde_json::json!({ "name": name.trim() })).await?;
        self.put(&id, "member", &self.me.clone(), serde_json::json!({ "name": my_name, "owner": true })).await?;
        Ok(id)
    }

    pub async fn invite(&self, team: &str) -> anyhow::Result<String> {
        let teams = self.teams.lock().await;
        teams.get(team).filter(|_| team != PERSONAL).ok_or_else(|| anyhow::anyhow!("unknown team"))?;
        let ep = self.endpoint.lock().await.clone();
        drop(teams);
        let a = match ep {
            Some(ep) => {
                // Include our relay so friends on other networks can find us quickly.
                let _ = tokio::time::timeout(Duration::from_secs(5), ep.online()).await;
                Self::my_addrs(&ep)
            }
            None => vec![],
        };
        let teams = self.teams.lock().await;
        let t = teams.get(team).ok_or_else(|| anyhow::anyhow!("unknown team"))?;
        let m = t
            .records
            .get(&("member".to_string(), self.me.clone()))
            .and_then(|r| r.value.get("name")?.as_str().map(String::from))
            .unwrap_or_default();
        let ticket = Ticket { t: t.meta.id.clone(), n: t.meta.name.clone(), s: t.meta.secret.clone(), e: self.me.clone(), a, m };
        Ok(format!("FS-{}", BASE32_NOPAD.encode(&serde_json::to_vec(&ticket)?)))
    }

    pub async fn join(self: &Arc<Self>, ticket: &str, my_name: &str) -> anyhow::Result<String> {
        let raw = ticket.trim().trim_start_matches("FS-");
        let bytes = BASE32_NOPAD
            .decode(raw.to_uppercase().as_bytes())
            .map_err(|_| anyhow::anyhow!("That invite code isn't valid. Copy the whole thing."))?;
        let tk: Ticket = serde_json::from_slice(&bytes)?;
        let id = tk.t.clone();
        self.hints
            .lock()
            .unwrap()
            .insert(tk.e.clone(), tk.a.clone());
        if !self.teams.lock().await.contains_key(&id) {
            let meta = TeamMeta { id: id.clone(), name: tk.n.clone(), secret: tk.s.clone() };
            let t = Team { path: self.team_path(&id), meta, records: HashMap::new() };
            t.save();
            self.teams.lock().await.insert(id.clone(), t);
        }
        // Seed the inviter as a member (with the oldest possible timestamp so the
        // real record wins) so we know who to dial; sync fills in everyone else.
        {
            let mut teams = self.teams.lock().await;
            if let Some(t) = teams.get_mut(&id) {
                t.merge(Record {
                    collection: "member".into(),
                    id: tk.e.clone(),
                    value: serde_json::json!({
                        "name": if tk.m.is_empty() { "Teammate who invited you" } else { tk.m.as_str() },
                        "addrs": tk.a,
                    }),
                    ts: 0,
                    author: String::new(),
                });
            }
        }
        self.put(&id, "member", &self.me.clone(), serde_json::json!({ "name": my_name })).await?;
        if let Some(ep) = self.endpoint.lock().await.clone() {
            let hub = self.clone();
            tokio::spawn(async move { hub.dial_all(&ep).await });
        }
        Ok(id)
    }

    pub async fn leave(&self, team: &str) -> anyhow::Result<()> {
        anyhow::ensure!(team != PERSONAL, "can't leave your personal space");
        let _ = self.delete(team, "member", &self.me.clone()).await;
        // Give the tombstone a moment to reach anyone connected.
        tokio::time::sleep(Duration::from_millis(500)).await;
        self.sessions.lock().await.remove(team);
        if let Some(t) = self.teams.lock().await.remove(team) {
            let _ = std::fs::remove_file(&t.path);
        }
        self.emit_peers().await;
        Ok(())
    }
}

pub fn ensure_blob_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.') && !Path::new(name).is_absolute()
}
