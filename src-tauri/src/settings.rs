use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// Encoder choice. `Auto` probes the GPU encoders in order (NVIDIA, AMD, Intel)
/// and only falls back to the CPU encoder if none of them work.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EncoderPref {
    Auto,
    Nvenc,
    Amf,
    Qsv,
    Cpu,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Folder where clips are saved.
    pub clips_dir: PathBuf,
    /// Folder where full-match VODs are saved.
    pub vods_dir: PathBuf,
    /// Seconds kept in the replay buffer (clip length).
    pub replay_seconds: u32,
    /// Global hotkey that saves a clip, in Tauri accelerator format.
    pub clip_hotkey: String,
    /// Global hotkey that starts/stops a VOD recording manually.
    pub vod_hotkey: String,
    /// Global hotkey that marks a moment in the running VOD.
    pub mark_hotkey: String,
    /// Keep the VOD folder under this many GB by deleting the oldest
    /// auto-named VODs. 0 = no limit.
    pub vod_limit_gb: u32,
    pub fps: u32,
    /// Video bitrate in Mbit/s.
    pub bitrate_mbps: u32,
    pub encoder: EncoderPref,
    /// Which monitor to capture (0 = primary).
    pub monitor: u32,
    /// Start the replay buffer automatically when Valorant is running.
    pub auto_replay: bool,
    /// Record the full session as a VOD automatically when Valorant is running.
    pub auto_vod: bool,
    pub record_system_audio: bool,
    pub record_mic: bool,
    /// Speakers/headset whose sound is recorded. None = Windows default output.
    pub output_device: Option<String>,
    /// Microphone to record. None = Windows default input.
    pub mic_device: Option<String>,
    /// Short beep when a clip is saved (no overlay is ever drawn).
    pub clip_sound: bool,
    /// Keep the app running in the tray when the window is closed.
    pub run_in_background: bool,
    pub launch_on_startup: bool,
    /// Optional override for the ffmpeg binary (otherwise the bundled one is used).
    pub ffmpeg_path: Option<PathBuf>,
    /// Where team data (plans, lineups, screenshots) is stored. None = app data folder.
    pub data_dir: Option<PathBuf>,
    /// Name your teammates see.
    pub display_name: String,
    /// Encoder detected by the last probe, cached so we do not probe on every start.
    pub detected_encoder: Option<EncoderPref>,
    /// Fallback mode that worked with the detected encoder (see ffmpeg::MODES).
    pub encoder_mode: u8,
}

impl Default for Settings {
    fn default() -> Self {
        let videos = std::env::var_os("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Videos").join("FiveStack"))
            .unwrap_or_else(|| PathBuf::from("FiveStack"));
        Self {
            clips_dir: videos.join("Clips"),
            vods_dir: videos.join("VODs"),
            replay_seconds: 30,
            clip_hotkey: "F8".into(),
            vod_hotkey: "Shift+F8".into(),
            mark_hotkey: "F9".into(),
            vod_limit_gb: 0,
            fps: 60,
            bitrate_mbps: 20,
            encoder: EncoderPref::Auto,
            monitor: 0,
            auto_replay: true,
            auto_vod: false,
            record_system_audio: true,
            record_mic: false,
            output_device: None,
            mic_device: None,
            clip_sound: true,
            run_in_background: true,
            launch_on_startup: false,
            ffmpeg_path: None,
            display_name: String::new(),
            data_dir: None,
            detected_encoder: None,
            encoder_mode: 0,
        }
    }
}

fn settings_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("settings.json")
}

pub fn load(app: &AppHandle) -> Settings {
    std::fs::read_to_string(settings_path(app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, s: &Settings) -> anyhow::Result<()> {
    let p = settings_path(app);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(p, serde_json::to_string_pretty(s)?)?;
    Ok(())
}
