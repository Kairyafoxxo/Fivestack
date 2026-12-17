//! Local smoke test: two peers, one team, check a record syncs both ways.
use fivestack_sync::Hub;
use std::sync::Arc;
use std::time::Duration;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let base = std::env::temp_dir().join(format!("fs-pair-{}", std::process::id()));
    let a = Hub::new(Arc::new(|_: &str, _| {}), base.join("a"));
    let b = Hub::new(Arc::new(|_: &str, _| {}), base.join("b"));
    tokio::spawn(a.clone().run());
    tokio::spawn(b.clone().run());
    let team = a.create_team("Test", "alice").await?;
    a.put(&team, "lineup", "l1", serde_json::json!({"title": "from a"})).await?;
    tokio::time::sleep(Duration::from_secs(4)).await;
    let ticket = a.invite(&team).await?;
    println!("ticket {} chars", ticket.len());
    b.join(&ticket, "bob").await?;
    for i in 0..60 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let got = b.list(&team, "lineup").await;
        if !got.is_empty() {
            println!("b got a's lineup after {i}s");
            b.put(&team, "plan", "p1", serde_json::json!({"title": "from b"})).await?;
            for j in 0..20 {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if !a.list(&team, "plan").await.is_empty() {
                    println!("a got b's live edit after {}ms; members on a: {:?}", j * 500, a.list(&team, "member").await.iter().map(|m| m.value.clone()).collect::<Vec<_>>());
                    return Ok(());
                }
            }
            anyhow::bail!("live push failed");
        }
    }
    anyhow::bail!("initial sync failed")
}
