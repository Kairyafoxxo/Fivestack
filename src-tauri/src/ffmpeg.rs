//! Locating the bundled ffmpeg and building low-impact capture command lines.
//!
//! Capture uses `ddagrab` (DXGI Desktop Duplication). Frames stay in GPU memory
//! as D3D11 textures and go straight into the GPU's dedicated video encoder
//! (NVENC / AMF / QuickSync), so the game's render pipeline and the CPU are
//! barely touched. This is the same approach OBS and Medal use.

use crate::settings::{EncoderPref, Settings};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Segment length of the replay buffer, in seconds. Keyframes are forced on
/// this boundary so segments can be joined without re-encoding.
pub const SEGMENT_SECS: u32 = 2;

pub fn binary(settings: &Settings) -> PathBuf {
    if let Some(p) = &settings.ffmpeg_path {
        if p.exists() {
            return p.clone();
        }
    }
    let exe_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join(exe_name);
            if bundled.exists() {
                return bundled;
            }
        }
    }
    PathBuf::from(exe_name)
}

/// A `Command` that never opens a console window and runs below normal
/// priority, so the game always wins the CPU scheduler.
pub fn command(bin: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    cmd
}

/// Video filter + encoder arguments for one encoder.
fn encoder_args(enc: EncoderPref, fps: u32, bitrate_mbps: u32) -> Vec<String> {
    let b = format!("{bitrate_mbps}M");
    let buf = format!("{}M", bitrate_mbps * 2);
    let gop = (fps * SEGMENT_SECS).to_string();
    let mut a: Vec<String> = match enc {
        EncoderPref::Nvenc => vec![
            "-c:v", "h264_nvenc", "-preset", "p3", "-tune", "ll", "-rc", "cbr",
            "-b:v", &b, "-maxrate", &b, "-bufsize", &buf, "-forced-idr", "1",
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        EncoderPref::Amf => vec![
            "-c:v", "h264_amf", "-usage", "lowlatency", "-quality", "speed", "-rc", "cbr",
            "-b:v", &b, "-maxrate", &b, "-bufsize", &buf,
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        EncoderPref::Qsv => vec![
            "-vf", "hwmap=derive_device=qsv,format=qsv", "-c:v", "h264_qsv", "-preset",
            "veryfast", "-b:v", &b, "-maxrate", &b, "-bufsize", &buf,
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        // Last resort only: copies frames to system memory and encodes on the CPU.
        EncoderPref::Cpu | EncoderPref::Auto => vec![
            "-vf", "hwdownload,format=bgra,format=yuv420p", "-c:v", "libx264", "-preset",
            "ultrafast", "-tune", "zerolatency", "-threads", "2", "-b:v", &b, "-maxrate", &b,
            "-bufsize", &buf,
        ]
        .into_iter()
        .map(String::from)
        .collect(),
    };
    a.extend(
        [
            "-g".to_string(),
            gop,
            "-force_key_frames".into(),
            format!("expr:gte(t,n_forced*{SEGMENT_SECS})"),
        ],
    );
    a
}

fn ddagrab_input(monitor: u32, fps: u32) -> Vec<String> {
    vec![
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        format!("ddagrab=output_idx={monitor}:framerate={fps}:dup_frames=1"),
    ]
}

/// Try each GPU encoder with a one-frame test encode and return the first that works.
pub fn probe_encoder(settings: &Settings) -> EncoderPref {
    let bin = binary(settings);
    for enc in [EncoderPref::Nvenc, EncoderPref::Amf, EncoderPref::Qsv] {
        let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into()];
        args.extend(ddagrab_input(settings.monitor, 30));
        args.extend(encoder_args(enc, 30, 5));
        args.extend(["-frames:v", "5", "-f", "null", "-"].map(String::from));
        let ok = command(&bin)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            return enc;
        }
    }
    EncoderPref::Cpu
}

/// Full argument list for the replay-buffer process. Video comes from ddagrab,
/// audio arrives as raw 48 kHz stereo f32 on stdin, and output is written as
/// rolling 2-second MPEG-TS segments into `segment_dir`.
pub fn replay_args(settings: &Settings, enc: EncoderPref, segment_dir: &Path, start_number: u64) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-y".into(),
    ];
    a.extend(ddagrab_input(settings.monitor, settings.fps));
    a.extend(
        [
            "-thread_queue_size", "1024", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i",
            "pipe:0", "-map", "0:v", "-map", "1:a",
        ]
        .map(String::from),
    );
    a.extend(encoder_args(enc, settings.fps, settings.bitrate_mbps));
    a.extend(
        [
            "-c:a", "aac", "-b:a", "160k", "-shortest", "-f", "segment", "-segment_time",
        ]
        .map(String::from),
    );
    a.push(SEGMENT_SECS.to_string());
    a.extend(["-segment_format", "mpegts", "-reset_timestamps", "0", "-segment_start_number"].map(String::from));
    a.push(start_number.to_string());
    a.push(segment_dir.join("seg_%06d.ts").to_string_lossy().into_owned());
    a
}

/// Join segments into an mp4 without re-encoding.
pub fn concat(settings: &Settings, segments: &[PathBuf], out: &Path) -> anyhow::Result<()> {
    let list = out.with_extension("txt");
    let body: String = segments
        .iter()
        .map(|p| format!("file '{}'\n", p.to_string_lossy().replace('\'', "'\\''")))
        .collect();
    std::fs::write(&list, body)?;
    let status = command(&binary(settings))
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i"])
        .arg(&list)
        .args(["-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart"])
        .arg(out)
        .stdin(Stdio::null())
        .status();
    let _ = std::fs::remove_file(&list);
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => anyhow::bail!("ffmpeg concat failed ({s})"),
        Err(e) => anyhow::bail!("could not run ffmpeg: {e}"),
    }
}

/// Grab one small frame for the library grid.
pub fn thumbnail(settings: &Settings, video: &Path, out: &Path) -> anyhow::Result<()> {
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let status = command(&binary(settings))
        .args(["-hide_banner", "-loglevel", "error", "-y", "-ss", "1", "-i"])
        .arg(video)
        .args(["-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5"])
        .arg(out)
        .stdin(Stdio::null())
        .status()?;
    anyhow::ensure!(status.success(), "thumbnail failed");
    Ok(())
}

/// Cut a section out of a clip without re-encoding.
pub fn trim(settings: &Settings, input: &Path, start: f64, end: f64, out: &Path) -> anyhow::Result<()> {
    let status = command(&binary(settings))
        .args(["-hide_banner", "-loglevel", "error", "-y", "-ss"])
        .arg(format!("{start:.3}"))
        .arg("-to")
        .arg(format!("{end:.3}"))
        .arg("-i")
        .arg(input)
        .args(["-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart"])
        .arg(out)
        .stdin(Stdio::null())
        .status()?;
    anyhow::ensure!(status.success(), "trim failed");
    Ok(())
}

/// Re-encode a clip so it fits under `target_mb` for sharing. Uses the GPU
/// encoder when there is one, so it is quick and light.
pub fn compress(
    settings: &Settings,
    enc: EncoderPref,
    input: &Path,
    duration: f64,
    target_mb: f64,
    out: &Path,
) -> anyhow::Result<()> {
    anyhow::ensure!(duration > 0.5, "clip is too short");
    // Leave ~8% headroom for container overhead and 128k audio.
    let total_kbps = target_mb * 8.0 * 1000.0 * 0.92 / duration;
    let video_kbps = (total_kbps - 128.0).max(300.0).round() as u32;
    let b = format!("{video_kbps}k");
    let buf = format!("{}k", video_kbps * 2);
    // Drop to 1080p max and 60 fps max for shared copies.
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(String::from)
        .to_vec();
    args.push(input.to_string_lossy().into_owned());
    args.extend(["-vf", "scale='min(1920,iw)':-2,fps=fps='min(60,source_fps)'"].map(String::from));
    let codec: &[&str] = match enc {
        EncoderPref::Nvenc => &["-c:v", "h264_nvenc", "-preset", "p5"],
        EncoderPref::Amf => &["-c:v", "h264_amf", "-quality", "balanced"],
        EncoderPref::Qsv => &["-c:v", "h264_qsv", "-preset", "medium"],
        _ => &["-c:v", "libx264", "-preset", "veryfast"],
    };
    args.extend(codec.iter().map(|s| s.to_string()));
    args.extend(["-b:v", &b, "-maxrate", &b, "-bufsize", &buf].map(String::from));
    args.extend(["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"].map(String::from));
    args.push(out.to_string_lossy().into_owned());
    let status = command(&binary(settings)).args(&args).stdin(Stdio::null()).status()?;
    anyhow::ensure!(status.success(), "compress failed");
    Ok(())
}
