//! FiveStack seed: an always-on teammate with no UI.
//!
//! It joins your team with a normal invite code, keeps a full copy of the
//! team's plans, lineups, notes and screenshots, and syncs with whoever is
//! online, so changes reach everyone even when the author has gone offline.
//!
//! Usage:
//!   fivestack-seed join <INVITE-CODE>   join a team (once), then keep running
//!   fivestack-seed                      run with the teams already joined
//!   fivestack-seed --data <DIR> ...     store data somewhere else
//!
//! Data lives in ./fivestack-seed-data by default (or $FIVESTACK_DATA).

use fivestack_sync::Hub;
use std::path::PathBuf;
use std::sync::Arc;

const NAME: &str = "Always-on seed";

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();

    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut data = std::env::var_os("FIVESTACK_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("fivestack-seed-data"));
    if let Some(i) = args.iter().position(|a| a == "--data") {
        anyhow::ensure!(i + 1 < args.len(), "--data needs a folder");
        data = PathBuf::from(args.remove(i + 1));
        args.remove(i);
    }
    if args.iter().any(|a| a == "-h" || a == "--help") {
        println!("fivestack-seed [--data DIR] [join INVITE-CODE]");
        return Ok(());
    }

    let hub = Hub::new(
        Arc::new(|event: &str, payload| {
            if event == "db-changed" {
                log::debug!("synced {payload}");
            }
        }),
        data.clone(),
    );

    if args.first().map(String::as_str) == Some("join") {
        let code = args.get(1).ok_or_else(|| anyhow::anyhow!("usage: fivestack-seed join <INVITE-CODE>"))?;
        let team = hub.join(code, NAME).await?;
        log::info!("joined team {team}");
    }

    let teams: Vec<_> = hub.teams().await.into_iter().filter(|t| !t.personal).collect();
    if teams.is_empty() {
        eprintln!("Not in any team yet. Run: fivestack-seed join <INVITE-CODE>");
        std::process::exit(2);
    }
    log::info!("seed id {}", hub.me());
    log::info!("data folder {}", data.display());
    for t in &teams {
        log::info!("serving team \"{}\"", t.name);
    }

    tokio::spawn(hub.clone().run());

    // Report connected teammates once a minute.
    let status = hub.clone();
    tokio::spawn(async move {
        let mut last = String::new();
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let line = status
                .teams()
                .await
                .into_iter()
                .filter(|t| !t.personal)
                .map(|t| format!("{}: {} online", t.name, t.online.len()))
                .collect::<Vec<_>>()
                .join(", ");
            if line != last {
                log::info!("{line}");
                last = line;
            }
        }
    });

    tokio::signal::ctrl_c().await?;
    log::info!("shutting down");
    Ok(())
}
