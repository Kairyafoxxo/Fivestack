//! Audio for recordings: desktop audio (WASAPI loopback) and optionally the
//! microphone, mixed into one 48 kHz stereo f32 stream and written to ffmpeg's
//! stdin. The mixer runs on the wall clock and pads with silence, so video and
//! audio stay in sync even when nothing is playing.

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const RATE: u32 = 48_000;

pub struct AudioPipe {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl AudioPipe {
    /// Stop the mixer. Dropping the writer closes ffmpeg's stdin, which makes
    /// ffmpeg finish its current segment and exit cleanly (`-shortest`).
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Which sources to record, and from which devices (None = Windows default).
#[derive(Debug, Clone, Default)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Config {
    pub desktop: bool,
    pub mic: bool,
    pub output_device: Option<String>,
    pub mic_device: Option<String>,
}

impl Config {
    pub fn from_settings(s: &crate::settings::Settings) -> Self {
        Self {
            desktop: s.record_system_audio,
            mic: s.record_mic,
            output_device: s.output_device.clone(),
            mic_device: s.mic_device.clone(),
        }
    }
}

/// Names of the audio devices Windows reports: (outputs, inputs).
pub fn list_devices() -> (Vec<String>, Vec<String>) {
    capture::list()
}

pub fn start<W: Write + Send + 'static>(out: W, cfg: Config) -> AudioPipe {
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    let thread = std::thread::Builder::new()
        .name("fivestack-audio".into())
        .spawn(move || run(out, cfg, stop2))
        .ok();
    AudioPipe { stop, thread }
}

fn run<W: Write>(mut out: W, cfg: Config, stop: Arc<AtomicBool>) {
    // Streams must be created and dropped on this thread (they are !Send on Windows).
    let sources = capture::open(&cfg);
    let started = Instant::now();
    let mut written: u64 = 0;
    let mut buf: Vec<u8> = Vec::with_capacity(48 * 2 * 4 * 20);
    while !stop.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(10));
        let due = (started.elapsed().as_secs_f64() * RATE as f64) as u64;
        let frames = due.saturating_sub(written) as usize;
        if frames == 0 {
            continue;
        }
        buf.clear();
        let mixed = sources.mix(frames);
        for s in mixed {
            buf.extend_from_slice(&s.to_le_bytes());
        }
        if out.write_all(&buf).is_err() {
            break;
        }
        written += frames as u64;
    }
    drop(sources);
    let _ = out.flush();
}

/// Shared queue of interleaved stereo samples at 48 kHz.
#[allow(dead_code)]
#[derive(Clone, Default)]
pub struct Queue(Arc<std::sync::Mutex<std::collections::VecDeque<f32>>>);

#[allow(dead_code)]
impl Queue {
    /// Push samples converted to 48 kHz stereo. Caps the queue at ~250 ms so a
    /// device clock that runs fast can never build up latency.
    pub fn push(&self, data: &[f32], channels: usize, rate: u32) {
        if channels == 0 || data.is_empty() {
            return;
        }
        let frames_in = data.len() / channels;
        let ratio = rate as f64 / RATE as f64;
        let frames_out = (frames_in as f64 / ratio) as usize;
        let mut q = self.0.lock().unwrap();
        for i in 0..frames_out {
            let src = ((i as f64 * ratio) as usize).min(frames_in - 1);
            let l = data[src * channels];
            let r = if channels > 1 { data[src * channels + 1] } else { l };
            q.push_back(l);
            q.push_back(r);
        }
        let cap = (RATE as usize / 4) * 2;
        while q.len() > cap {
            q.pop_front();
        }
    }

    fn add_into(&self, dst: &mut [f32]) {
        let mut q = self.0.lock().unwrap();
        for d in dst.iter_mut() {
            match q.pop_front() {
                Some(s) => *d += s,
                None => break,
            }
        }
    }
}

pub struct Sources {
    #[allow(dead_code)]
    queues: Vec<Queue>,
    #[cfg(windows)]
    _streams: Vec<cpal::Stream>,
}

impl Sources {
    fn mix(&self, frames: usize) -> Vec<f32> {
        let mut out = vec![0.0f32; frames * 2];
        for q in &self.queues {
            q.add_into(&mut out);
        }
        for s in out.iter_mut() {
            *s = s.clamp(-1.0, 1.0);
        }
        out
    }
}

#[cfg(windows)]
mod capture {
    use super::{Config, Queue, Sources};
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

    fn open_one(device: &cpal::Device, config: cpal::SupportedStreamConfig) -> Option<(Queue, cpal::Stream)> {
        let q = Queue::default();
        let channels = config.channels() as usize;
        let rate = config.sample_rate();
        let stream_config: cpal::StreamConfig = config.into();
        let err = |e| log::warn!("audio stream error: {e}");
        let stream = match config.sample_format() {
            cpal::SampleFormat::F32 => {
                let q2 = q.clone();
                device.build_input_stream(
                    stream_config,
                    move |d: &[f32], _: &_| q2.push(d, channels, rate),
                    err,
                    None,
                )
            }
            cpal::SampleFormat::I16 => {
                let q2 = q.clone();
                device.build_input_stream(
                    stream_config,
                    move |d: &[i16], _: &_| {
                        let f: Vec<f32> = d.iter().map(|s| *s as f32 / 32768.0).collect();
                        q2.push(&f, channels, rate)
                    },
                    err,
                    None,
                )
            }
            other => {
                log::warn!("unsupported sample format {other:?}");
                return None;
            }
        }
        .ok()?;
        stream.play().ok()?;
        Some((q, stream))
    }

    /// The chosen device by name, falling back to the Windows default if it is
    /// unplugged or was never chosen.
    fn pick(name: &Option<String>, devices: Option<Vec<cpal::Device>>, default: Option<cpal::Device>) -> Option<cpal::Device> {
        if let (Some(name), Some(devices)) = (name, devices) {
            if let Some(d) = devices.into_iter().find(|d| d.to_string() == *name) {
                return Some(d);
            }
            log::warn!("audio device {name:?} not found, using the default");
        }
        default
    }

    pub fn list() -> (Vec<String>, Vec<String>) {
        let host = cpal::default_host();
        let names = |it: Option<Vec<cpal::Device>>| it.unwrap_or_default().iter().map(|d| d.to_string()).collect::<Vec<_>>();
        (
            names(host.output_devices().ok().map(|i| i.collect())),
            names(host.input_devices().ok().map(|i| i.collect())),
        )
    }

    pub fn open(cfg: &Config) -> Sources {
        let host = cpal::default_host();
        let mut queues = Vec::new();
        let mut streams = Vec::new();
        if cfg.desktop {
            // On WASAPI, an input stream on an *output* device is a loopback capture.
            let dev = pick(&cfg.output_device, host.output_devices().ok().map(|i| i.collect()), host.default_output_device());
            if let Some(dev) = dev {
                if let Ok(c) = dev.default_output_config() {
                    if let Some((q, s)) = open_one(&dev, c) {
                        queues.push(q);
                        streams.push(s);
                    }
                }
            }
        }
        if cfg.mic {
            let dev = pick(&cfg.mic_device, host.input_devices().ok().map(|i| i.collect()), host.default_input_device());
            if let Some(dev) = dev {
                if let Ok(c) = dev.default_input_config() {
                    if let Some((q, s)) = open_one(&dev, c) {
                        queues.push(q);
                        streams.push(s);
                    }
                }
            }
        }
        Sources { queues, _streams: streams }
    }
}

#[cfg(not(windows))]
mod capture {
    use super::{Config, Sources};
    pub fn list() -> (Vec<String>, Vec<String>) {
        (Vec::new(), Vec::new())
    }
    /// Recording is Windows-only; other platforms get silence so the app still builds.
    pub fn open(_cfg: &Config) -> Sources {
        Sources { queues: Vec::new() }
    }
}
