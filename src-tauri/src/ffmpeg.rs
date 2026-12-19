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

/// How frames reach a GPU encoder. Some driver/GPU combos (older AMD cards in
/// particular) reject the tuned options or GPU-side frames, so we fall back.
/// 0 = GPU frames + tuned options, 1 = GPU frames + basic options,
/// 2 = frames copied to memory as NV12 + basic options (still GPU encoding).
pub const MODES: [u8; 3] = [0, 1, 2];

fn basic_gpu_args(codec: &str, mode: u8, b: &str) -> Vec<String> {
    let mut a: Vec<String> = Vec::new();
    if mode == 2 {
        a.extend(["-vf", "hwdownload,format=bgra,format=nv12"].map(String::from));
    }
    a.extend(["-c:v", codec, "-b:v", b].map(String::from));
    a
}

/// Video filter + encoder arguments for one encoder.
fn encoder_args(enc: EncoderPref, mode: u8, fps: u32, bitrate_mbps: u32) -> Vec<String> {
    let b = format!("{bitrate_mbps}M");
    let buf = format!("{}M", bitrate_mbps * 2);
    // 1 s keyframe interval: snappy seeking in clips and VODs, and every
    // 2 s segment boundary is still a keyframe (forced below).
    let gop = fps.to_string();
    let codec = match enc {
        EncoderPref::Nvenc => Some("h264_nvenc"),
        EncoderPref::Amf => Some("h264_amf"),
        EncoderPref::Qsv => Some("h264_qsv"),
        _ => None,
    };
    let mut a: Vec<String> = match (enc, codec) {
        (_, Some(c)) if mode > 0 && enc != EncoderPref::Qsv => basic_gpu_args(c, mode, &b),
        (EncoderPref::Qsv, Some(c)) if mode > 0 => {
            let mut v: Vec<String> = ["-vf", "hwdownload,format=bgra,format=nv12"].map(String::from).to_vec();
            v.extend(["-c:v", c, "-b:v", &b].map(String::from));
            v
        }
        _ => match enc {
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
            "-vf",
            if std::env::var_os("FIVESTACK_TEST_PATTERN").is_some() { "format=yuv420p" } else { "hwdownload,format=bgra,format=yuv420p" }, "-c:v", "libx264", "-preset",
            "ultrafast", "-tune", "zerolatency", "-threads", "2", "-b:v", &b, "-maxrate", &b,
            "-bufsize", &buf,
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        },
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
    // Tests on machines without a GPU use a moving test pattern instead.
    if std::env::var_os("FIVESTACK_TEST_PATTERN").is_some() {
        return vec!["-f".into(), "lavfi".into(), "-i".into(), format!("testsrc2=size=1280x720:rate={fps}")];
    }
    vec![
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        format!("ddagrab=output_idx={monitor}:framerate={fps}:dup_frames=1"),
    ]
}

/// Result of testing the encoders on this PC.
pub struct Probe {
    pub encoder: EncoderPref,
    pub mode: u8,
    /// One line per failed attempt, with ffmpeg's own error, for the Settings page.
    pub log: Vec<String>,
}

fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join(" | ")
}

fn test_encode(bin: &Path, monitor: u32, enc: EncoderPref, mode: u8) -> Result<(), String> {
    let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into()];
    args.extend(ddagrab_input(monitor, 30));
    args.extend(encoder_args(enc, mode, 30, 5));
    args.extend(["-frames:v", "5", "-f", "null", "-"].map(String::from));
    match command(bin).args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output() {
        Ok(o) if o.status.success() => Ok(()),
        Ok(o) => Err(last_lines(&String::from_utf8_lossy(&o.stderr), 3)),
        Err(e) => Err(format!("couldn't run ffmpeg: {e}")),
    }
}

/// Try each GPU encoder (and fallback modes) with a short test encode and
/// return the first that works.
pub fn probe_encoder(settings: &Settings) -> Probe {
    let bin = binary(settings);
    let mut log = Vec::new();
    for enc in [EncoderPref::Nvenc, EncoderPref::Amf, EncoderPref::Qsv] {
        for mode in MODES {
            match test_encode(&bin, settings.monitor, enc, mode) {
                Ok(()) => return Probe { encoder: enc, mode, log },
                Err(e) => {
                    let short = e.contains("Cannot load") || e.contains("not found") || e.contains("No device") || e.contains("Unknown encoder");
                    log.push(format!("{enc:?} mode {mode}: {e}"));
                    // Missing driver/hardware: no point trying the other modes.
                    if short {
                        break;
                    }
                }
            }
        }
    }
    if let Err(e) = test_encode(&bin, settings.monitor, EncoderPref::Cpu, 0) {
        log.push(format!("Cpu: {e}"));
    }
    Probe { encoder: EncoderPref::Cpu, mode: 0, log }
}

/// Full argument list for the replay-buffer process. Video comes from ddagrab,
/// audio arrives as raw 48 kHz stereo f32 on stdin, and output is written as
/// rolling 2-second MPEG-TS segments into `segment_dir`.
pub fn replay_args(settings: &Settings, enc: EncoderPref, mode: u8, segment_dir: &Path, start_number: u64) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-y".into(),
    ];
    a.extend(ddagrab_input(settings.monitor, settings.fps));
    a.extend(
        [
            // Raw PCM input options: -sample_rate/-ch_layout (newer ffmpeg
            // builds reject the old -ar/-ac spelling for raw input). No input
            // -thread_queue_size: ffmpeg 9 only accepts it on outputs.
            "-f", "f32le", "-sample_rate", "48000", "-ch_layout", "stereo", "-i",
            "pipe:0", "-map", "0:v", "-map", "1:a",
        ]
        .map(String::from),
    );
    a.extend(encoder_args(enc, mode, settings.fps, settings.bitrate_mbps));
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

/// Length of a video in seconds (read from ffmpeg's own banner).
pub fn duration(settings: &Settings, video: &Path) -> Option<f64> {
    let out = command(&binary(settings)).args(["-hide_banner", "-i"]).arg(video).stdin(Stdio::null()).output().ok()?;
    let text = String::from_utf8_lossy(&out.stderr);
    let d = text.split("Duration: ").nth(1)?.split(',').next()?.trim().to_string();
    let mut secs = 0.0;
    for part in d.split(':') {
        secs = secs * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(secs)
}

fn run(settings: &Settings, args: &[String], what: &str) -> anyhow::Result<()> {
    let out = command(&binary(settings)).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output()?;
    if !out.status.success() {
        anyhow::bail!("{what} failed: {}", last_lines(&String::from_utf8_lossy(&out.stderr), 2));
    }
    Ok(())
}

/// Frame-accurate cut: re-encodes just the selected part (low priority, CPU).
pub fn trim_exact(settings: &Settings, input: &Path, start: f64, end: f64, out: &Path) -> anyhow::Result<()> {
    let args: Vec<String> = vec![
        "-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into(),
        "-ss".into(), format!("{start:.3}"), "-i".into(), input.to_string_lossy().into_owned(),
        "-t".into(), format!("{:.3}", end - start),
        "-c:v".into(), "libx264".into(), "-preset".into(), "veryfast".into(), "-crf".into(), "18".into(),
        "-pix_fmt".into(), "yuv420p".into(), "-c:a".into(), "aac".into(), "-b:a".into(), "160k".into(),
        "-movflags".into(), "+faststart".into(), out.to_string_lossy().into_owned(),
    ];
    run(settings, &args, "trim")
}

/// Re-encode a copy that fits under `target_mb` (Discord's upload limit).
pub fn export_small(settings: &Settings, input: &Path, target_mb: f64, out: &Path) -> anyhow::Result<()> {
    let dur = duration(settings, input).filter(|d| *d > 0.0).ok_or_else(|| anyhow::anyhow!("couldn't read the video length"))?;
    let audio_k = 96.0;
    // 92% of the budget for safety (container overhead, rate control drift).
    let total_k = target_mb * 8.0 * 1024.0 * 0.92 / dur;
    let video_k = (total_k - audio_k).max(150.0);
    anyhow::ensure!(total_k > audio_k + 150.0, "this video is too long to fit in {target_mb} MB; trim it first");
    let height = if video_k < 1500.0 { 540 } else if video_k < 4000.0 { 720 } else { 1080 };
    let fps = if video_k < 2500.0 { 30 } else { 60 };
    let args: Vec<String> = vec![
        "-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into(),
        "-i".into(), input.to_string_lossy().into_owned(),
        "-vf".into(), format!("scale=-2:'min({height},ih)',fps={fps}"),
        "-c:v".into(), "libx264".into(), "-preset".into(), "veryfast".into(),
        "-b:v".into(), format!("{video_k:.0}k"), "-maxrate".into(), format!("{video_k:.0}k"),
        "-bufsize".into(), format!("{:.0}k", video_k * 2.0), "-pix_fmt".into(), "yuv420p".into(),
        "-c:a".into(), "aac".into(), "-b:a".into(), format!("{audio_k:.0}k"),
        "-movflags".into(), "+faststart".into(), out.to_string_lossy().into_owned(),
    ];
    run(settings, &args, "export")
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


#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// End-to-end check against a real ffmpeg build: screen capture (ddagrab),
    /// raw audio on stdin, CPU encode, 2 s segments. Runs only when
    /// FIVESTACK_FFMPEG points at the ffmpeg.exe we ship (CI on Windows).
    #[test]
    fn real_capture_pipeline() {
        let Some(bin) = std::env::var_os("FIVESTACK_FFMPEG") else { return };
        let s = Settings { ffmpeg_path: Some(PathBuf::from(bin)), fps: 30, bitrate_mbps: 4, ..Settings::default() };

        let probe = probe_encoder(&s);
        println!("probe -> {:?} mode {}", probe.encoder, probe.mode);
        for l in &probe.log {
            println!("  {l}");
        }

        let dir = std::env::temp_dir().join("fivestack-pipeline-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut args = replay_args(&s, EncoderPref::Cpu, 0, &dir, 0);
        // CI machines have no GPU for ddagrab; swap in a test pattern so the rest
        // of the command line (audio input, encoder, segmenter) is still checked.
        if std::env::var_os("FIVESTACK_NO_DDAGRAB").is_some() {
            for a in args.iter_mut() {
                if a.starts_with("ddagrab=") {
                    *a = "testsrc2=size=1280x720:rate=30".into();
                }
            }
            if let Some(i) = args.iter().position(|a| a == "-vf") {
                args[i + 1] = "format=yuv420p".into();
            }
        }
        let mut child = command(&binary(&s))
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn ffmpeg");
        let mut stdin = child.stdin.take().unwrap();
        // 7 seconds of silence, paced like the real mixer.
        let chunk = vec![0u8; 48_000 / 10 * 2 * 4];
        for _ in 0..70 {
            if stdin.write_all(&chunk).is_err() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        drop(stdin);
        let out = child.wait_with_output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        println!("ffmpeg exit {:?}\n{err}", out.status);
        let segs = std::fs::read_dir(&dir).unwrap().count();
        println!("segments: {segs}");
        assert!(segs >= 2, "capture produced {segs} segments: {err}");
    }
}
