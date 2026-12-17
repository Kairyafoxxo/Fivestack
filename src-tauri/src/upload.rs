//! Streams a local file to Supabase Storage so the whole clip never has to be
//! loaded into the webview's memory.

use futures_util::StreamExt;
use serde::Deserialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadRequest {
    pub file_path: String,
    /// Supabase project URL, e.g. https://xyz.supabase.co
    pub supabase_url: String,
    pub anon_key: String,
    /// The signed-in user's access token.
    pub access_token: String,
    pub bucket: String,
    pub object_path: String,
    /// Id echoed back in progress events so the UI knows which upload it is.
    pub upload_id: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    upload_id: String,
    sent: u64,
    total: u64,
}

pub async fn upload(app: AppHandle, req: UploadRequest) -> anyhow::Result<()> {
    anyhow::ensure!(req.supabase_url.starts_with("https://"), "Supabase URL must be https");
    let file = tokio::fs::File::open(&req.file_path).await?;
    let total = file.metadata().await?.len();
    let sent = Arc::new(AtomicU64::new(0));
    let last_emit = Arc::new(AtomicU64::new(0));
    let (app2, id) = (app.clone(), req.upload_id.clone());
    let stream = tokio_util::io::ReaderStream::with_capacity(file, 256 * 1024).map(move |chunk| {
        if let Ok(c) = &chunk {
            let now = sent.fetch_add(c.len() as u64, Ordering::SeqCst) + c.len() as u64;
            // Emit about every 2 MB to keep IPC chatter low.
            if now - last_emit.load(Ordering::SeqCst) > 2_000_000 || now == total {
                last_emit.store(now, Ordering::SeqCst);
                let _ = app2.emit(
                    "upload-progress",
                    Progress { upload_id: id.clone(), sent: now, total },
                );
            }
        }
        chunk
    });

    let content_type = match req.file_path.rsplit('.').next().map(|s| s.to_ascii_lowercase()) {
        Some(e) if e == "png" => "image/png",
        Some(e) if e == "jpg" || e == "jpeg" => "image/jpeg",
        Some(e) if e == "webp" => "image/webp",
        _ => "video/mp4",
    };
    let url = format!(
        "{}/storage/v1/object/{}/{}",
        req.supabase_url.trim_end_matches('/'),
        req.bucket,
        req.object_path
    );
    let res = reqwest::Client::new()
        .post(url)
        .header("Authorization", format!("Bearer {}", req.access_token))
        .header("apikey", &req.anon_key)
        .header("Content-Type", content_type)
        .header("Content-Length", total)
        .header("x-upsert", "false")
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await?;
    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        if status.as_u16() == 413 || body.contains("exceeded the maximum") {
            anyhow::bail!("This file is bigger than your Supabase storage upload limit. Trim it first.");
        }
        anyhow::bail!("upload failed ({status}): {body}");
    }
    Ok(())
}
