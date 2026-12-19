//! Replay buffer + VOD recorder.
//!
//! One ffmpeg process (one capture, one hardware encode) serves both features:
//! it writes rolling 2-second segments. A janitor deletes segments that fall
//! out of the replay window, except while a VOD is being recorded, when they are
//! kept and joined into one file at the end. Saving a clip just joins the last
//! few segments with `-c copy`, which costs almost nothing.

use crate::{audio, ffmpeg, settings::Settings};
use chrono::Local;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub buffering: bool,
    pub vod_recording: bool,
    pub vod_started_at: Option<String>,
    pub encoder: Option<String>,
    pub game_running: bool,
    pub last_error: Option<String>,
    /// Why GPU encoders were skipped in the last encoder test (for Settings).
    pub probe_log: Vec<String>,
    /// The user (or auto-start) wants the buffer running; the watchdog restarts it.
    pub wanted: bool,
}

pub struct Recorder {
    child: Option<Child>,
    audio: Option<audio::AudioPipe>,
    segment_dir: PathBuf,
    janitor_stop: Arc<AtomicBool>,
    /// First segment index to keep for the running VOD (u64::MAX = no VOD).
    keep_from: Arc<AtomicU64>,
    vod_started: Option<chrono::DateTime<Local>>,
    started_at: Option<Instant>,
    pub status: Status,
}

fn segment_index(p: &Path) -> Option<u64> {
    p.file_stem()?.to_str()?.strip_prefix("seg_")?.parse().ok()
}

fn segments(dir: &Path) -> Vec<(u64, PathBuf)> {
    let mut v: Vec<(u64, PathBuf)> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter_map(|p| segment_index(&p).map(|i| (i, p)))
                .collect()
        })
        .unwrap_or_default();
    v.sort_by_key(|(i, _)| *i);
    v
}

fn stamp() -> String {
    Local::now().format("%Y-%m-%d %H-%M-%S").to_string()
}

impl Recorder {
    pub fn new(segment_dir: PathBuf) -> Self {
        Self {
            child: None,
            audio: None,
            segment_dir,
            janitor_stop: Arc::new(AtomicBool::new(false)),
            keep_from: Arc::new(AtomicU64::new(u64::MAX)),
            vod_started: None,
            started_at: None,
            status: Status::default(),
        }
    }

    /// Is ffmpeg alive? If it died, clean up and record why, so the app never
    /// shows "buffering" when nothing is being captured.
    pub fn is_running(&mut self) -> bool {
        let exited = match &mut self.child {
            Some(c) => match c.try_wait() {
                Ok(None) => return true,
                Ok(Some(code)) => Some(code.to_string()),
                Err(e) => Some(e.to_string()),
            },
            None => None,
        };
        if let Some(code) = exited {
            self.child = None;
            if let Some(a) = self.audio.take() {
                a.stop();
            }
            self.janitor_stop.store(true, Ordering::SeqCst);
            self.status.buffering = false;
            let log = std::fs::read_to_string(self.log_path()).unwrap_or_default();
            let tail: Vec<&str> = log.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let why = tail[tail.len().saturating_sub(2)..].join(" | ");
            let ran = self.started_at.map(|t| t.elapsed().as_secs()).unwrap_or(0);
            self.status.last_error = Some(if why.is_empty() {
                format!("Capture stopped after {ran}s (ffmpeg {code}).")
            } else {
                format!("Capture stopped after {ran}s: {why}")
            });
            log::warn!("{}", self.status.last_error.as_deref().unwrap_or_default());
        }
        false
    }

    pub fn log_path(&self) -> PathBuf {
        self.segment_dir.with_file_name("ffmpeg.log")
    }

    pub fn start(&mut self, settings: &Settings) -> anyhow::Result<()> {
        if self.is_running() {
            return Ok(());
        }
        let (enc, mode) = match settings.encoder {
            crate::settings::EncoderPref::Auto => match settings.detected_encoder {
                Some(e) => (e, settings.encoder_mode),
                None => {
                    let p = ffmpeg::probe_encoder(settings);
                    self.status.probe_log = p.log;
                    (p.encoder, p.mode)
                }
            },
            // A manually chosen encoder uses the mode found for it, if any.
            e if Some(e) == settings.detected_encoder => (e, settings.encoder_mode),
            e => (e, 0),
        };
        // Keep existing segments if a VOD is in progress (e.g. restarting after
        // the capture was interrupted by a resolution change), and continue numbering.
        let vod_active = self.keep_from.load(Ordering::SeqCst) != u64::MAX;
        if !vod_active {
            let _ = std::fs::remove_dir_all(&self.segment_dir);
        }
        std::fs::create_dir_all(&self.segment_dir)?;
        let start_number = segments(&self.segment_dir).last().map(|(i, _)| i + 1).unwrap_or(0);

        let args = ffmpeg::replay_args(settings, enc, mode, &self.segment_dir, start_number);
        let log = std::fs::File::create(self.log_path())
            .map(Stdio::from)
            .unwrap_or_else(|_| Stdio::null());
        let mut child = ffmpeg::command(&ffmpeg::binary(settings))
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(log)
            .spawn()
            .map_err(|e| anyhow::anyhow!("could not start ffmpeg: {e}"))?;
        let stdin = child.stdin.take().expect("stdin is piped");
        self.audio = Some(audio::start(stdin, audio::Config::from_settings(settings)));
        self.child = Some(child);
        self.started_at = Some(Instant::now());

        // Janitor: keep only what the replay window (or a running VOD) needs.
        self.janitor_stop = Arc::new(AtomicBool::new(false));
        let stop = self.janitor_stop.clone();
        let keep_from = self.keep_from.clone();
        let dir = self.segment_dir.clone();
        let keep_n = (settings.replay_seconds / ffmpeg::SEGMENT_SECS + 3) as usize;
        std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_secs(2));
                let segs = segments(&dir);
                if segs.len() <= keep_n {
                    continue;
                }
                let vod_from = keep_from.load(Ordering::SeqCst);
                for (i, p) in &segs[..segs.len() - keep_n] {
                    if *i < vod_from {
                        let _ = std::fs::remove_file(p);
                    }
                }
            }
        });

        self.status.buffering = true;
        self.status.encoder = Some(format!("{enc:?}").to_lowercase() + if mode == 2 { " compat" } else { "" });
        self.status.last_error = None;
        Ok(())
    }

    /// Stop capturing. Finishes a running VOD first so nothing is lost.
    pub fn stop(&mut self, settings: &Settings) -> Option<PathBuf> {
        let vod = if self.vod_started.is_some() {
            self.shutdown_process();
            self.stop_vod(settings).ok()
        } else {
            None
        };
        self.shutdown_process();
        self.janitor_stop.store(true, Ordering::SeqCst);
        self.status.buffering = false;
        vod
    }

    fn shutdown_process(&mut self) {
        if let Some(a) = self.audio.take() {
            a.stop(); // closes stdin -> ffmpeg finalizes and exits
        }
        if let Some(mut c) = self.child.take() {
            let deadline = Instant::now() + Duration::from_secs(4);
            loop {
                match c.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
                    _ => {
                        let _ = c.kill();
                        let _ = c.wait();
                        break;
                    }
                }
            }
        }
    }

    /// Collect the segments for the last `seconds` (the clip the user just asked for).
    pub fn clip_segments(&self, seconds: u32) -> Vec<PathBuf> {
        let segs = segments(&self.segment_dir);
        let n = (seconds.div_ceil(ffmpeg::SEGMENT_SECS) + 1) as usize;
        let start = segs.len().saturating_sub(n);
        segs[start..].iter().map(|(_, p)| p.clone()).collect()
    }

    pub fn start_vod(&mut self) {
        if self.vod_started.is_some() {
            return;
        }
        let next = segments(&self.segment_dir).last().map(|(i, _)| *i).unwrap_or(0);
        self.keep_from.store(next, Ordering::SeqCst);
        let now = Local::now();
        self.vod_started = Some(now);
        self.status.vod_recording = true;
        self.status.vod_started_at = Some(now.to_rfc3339());
    }

    /// Join every segment since the VOD started into one mp4.
    pub fn stop_vod(&mut self, settings: &Settings) -> anyhow::Result<PathBuf> {
        let started = self.vod_started.take().ok_or_else(|| anyhow::anyhow!("no VOD running"))?;
        let from = self.keep_from.swap(u64::MAX, Ordering::SeqCst);
        self.status.vod_recording = false;
        self.status.vod_started_at = None;
        let segs: Vec<PathBuf> = segments(&self.segment_dir)
            .into_iter()
            .filter(|(i, _)| *i >= from)
            .map(|(_, p)| p)
            .collect();
        anyhow::ensure!(!segs.is_empty(), "VOD has no footage");
        std::fs::create_dir_all(&settings.vods_dir)?;
        let out = settings
            .vods_dir
            .join(format!("VOD {}.mp4", started.format("%Y-%m-%d %H-%M-%S")));
        ffmpeg::concat(settings, &segs, &out)?;
        Ok(out)
    }
}

/// Save a clip from already-collected segments. Runs on a worker thread.
pub fn save_clip(settings: &Settings, segs: Vec<PathBuf>) -> anyhow::Result<PathBuf> {
    anyhow::ensure!(!segs.is_empty(), "replay buffer is empty");
    std::fs::create_dir_all(&settings.clips_dir)?;
    // Copy the segments first: the janitor may delete them while ffmpeg reads.
    let tmp = std::env::temp_dir().join(format!(
        "fivestack-clip-{}",
        Local::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp)?;
    let mut copies = Vec::new();
    for (n, s) in segs.iter().enumerate() {
        let dst = tmp.join(format!("{n:04}.ts"));
        if std::fs::copy(s, &dst).is_ok() {
            copies.push(dst);
        }
    }
    let out = settings.clips_dir.join(format!("Clip {}.mp4", stamp()));
    let r = ffmpeg::concat(settings, &copies, &out);
    let _ = std::fs::remove_dir_all(&tmp);
    r?;
    let _ = ffmpeg::thumbnail(settings, &out, &crate::library::thumb_path(&out));
    Ok(out)
}
