//! Local clip/VOD library: listing, thumbnails, rename, trim, delete.

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    /// Unix millis.
    pub modified: u64,
    pub thumb: Option<String>,
}

pub fn thumb_path(video: &Path) -> PathBuf {
    let dir = video.parent().unwrap_or(Path::new(".")).join(".thumbs");
    let stem = video.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    dir.join(format!("{stem}.jpg"))
}

pub fn list(dir: &Path) -> Vec<MediaFile> {
    let mut out: Vec<MediaFile> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| {
                    let p = e.path();
                    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
                    if !matches!(ext.as_str(), "mp4" | "mkv" | "mov") {
                        return None;
                    }
                    let meta = e.metadata().ok()?;
                    let modified = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    let thumb = thumb_path(&p);
                    Some(MediaFile {
                        name: p.file_stem()?.to_string_lossy().into_owned(),
                        path: p.to_string_lossy().into_owned(),
                        size: meta.len(),
                        modified,
                        thumb: thumb.exists().then(|| thumb.to_string_lossy().into_owned()),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by_key(|f| std::cmp::Reverse(f.modified));
    out
}

/// Only allow touching files inside the user's clip/VOD folders.
pub fn ensure_inside(path: &Path, roots: &[&Path]) -> anyhow::Result<PathBuf> {
    let p = std::fs::canonicalize(path)?;
    for r in roots {
        if let Ok(r) = std::fs::canonicalize(r) {
            if p.starts_with(&r) {
                return Ok(p);
            }
        }
    }
    anyhow::bail!("file is outside the FiveStack folders")
}

pub fn rename(path: &Path, new_name: &str) -> anyhow::Result<PathBuf> {
    let clean: String = new_name
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        .collect();
    let clean = clean.trim();
    anyhow::ensure!(!clean.is_empty(), "name is empty");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("mp4");
    let dst = path.with_file_name(format!("{clean}.{ext}"));
    anyhow::ensure!(!dst.exists(), "a file with that name already exists");
    std::fs::rename(path, &dst)?;
    let t = thumb_path(path);
    if t.exists() {
        let _ = std::fs::rename(&t, thumb_path(&dst));
    }
    Ok(dst)
}

/// Move to the Recycle Bin rather than deleting outright.
pub fn delete(path: &Path) -> anyhow::Result<()> {
    trash::delete(path)?;
    let _ = std::fs::remove_file(thumb_path(path));
    Ok(())
}
