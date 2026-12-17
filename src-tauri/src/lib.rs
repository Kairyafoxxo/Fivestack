mod audio;
mod ffmpeg;
mod game;
mod library;
mod recorder;
mod settings;
mod upload;

use recorder::{Recorder, Status};
use settings::Settings;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub struct AppState {
    settings: Mutex<Settings>,
    recorder: Mutex<Recorder>,
    quitting: AtomicBool,
    /// True when the buffer was started automatically because Valorant launched.
    auto_started: AtomicBool,
}

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn beep(ok: bool) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Diagnostics::Debug::MessageBeep;
        use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONHAND, MB_OK};
        MessageBeep(if ok { MB_OK } else { MB_ICONHAND });
    }
    #[cfg(not(windows))]
    let _ = ok;
}

fn status(app: &AppHandle) -> Status {
    let st = app.state::<AppState>();
    let mut rec = st.recorder.lock().unwrap();
    let running = rec.is_running();
    rec.status.buffering = running;
    rec.status.clone()
}

fn emit_status(app: &AppHandle) {
    let _ = app.emit("recorder-status", status(app));
}

// ---------------------------------------------------------------- recording

fn start_buffer_inner(app: &AppHandle) -> anyhow::Result<()> {
    let st = app.state::<AppState>();
    let mut s = st.settings.lock().unwrap().clone();
    // Probe the GPU encoder once and remember it.
    if s.encoder == settings::EncoderPref::Auto && s.detected_encoder.is_none() {
        let enc = ffmpeg::probe_encoder(&s);
        // Only remember a working GPU encoder; a CPU result may just mean the
        // probe ran at a bad moment (e.g. a locked screen), so try again next time.
        if enc != settings::EncoderPref::Cpu {
            s.detected_encoder = Some(enc);
            *st.settings.lock().unwrap() = s.clone();
            let _ = settings::save(app, &s);
        }
    }
    let r = st.recorder.lock().unwrap().start(&s);
    if let Err(e) = &r {
        st.recorder.lock().unwrap().status.last_error = Some(e.to_string());
    }
    emit_status(app);
    r
}

fn stop_buffer_inner(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let vod = st.recorder.lock().unwrap().stop(&s);
    if let Some(v) = vod {
        let _ = ffmpeg::thumbnail(&s, &v, &library::thumb_path(&v));
        let _ = app.emit("vod-saved", v.to_string_lossy().to_string());
    }
    emit_status(app);
}

fn save_clip_inner(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let segs = {
        let mut rec = st.recorder.lock().unwrap();
        if !rec.is_running() {
            drop(rec);
            if s.clip_sound {
                beep(false);
            }
            let _ = app.emit("clip-error", "The replay buffer is not running.");
            return;
        }
        rec.clip_segments(s.replay_seconds)
    };
    if s.clip_sound {
        beep(true);
    }
    let app = app.clone();
    std::thread::spawn(move || match recorder::save_clip(&s, segs) {
        Ok(p) => {
            let _ = app.emit("clip-saved", p.to_string_lossy().to_string());
        }
        Err(e) => {
            let _ = app.emit("clip-error", e.to_string());
        }
    });
}

fn toggle_vod_inner(app: &AppHandle) -> anyhow::Result<bool> {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let recording = st.recorder.lock().unwrap().status.vod_recording;
    if recording {
        let out = st.recorder.lock().unwrap().stop_vod(&s)?;
        let _ = ffmpeg::thumbnail(&s, &out, &library::thumb_path(&out));
        let _ = app.emit("vod-saved", out.to_string_lossy().to_string());
        emit_status(app);
        Ok(false)
    } else {
        if !st.recorder.lock().unwrap().is_running() {
            start_buffer_inner(app)?;
        }
        st.recorder.lock().unwrap().start_vod();
        emit_status(app);
        Ok(true)
    }
}

fn register_hotkeys(app: &AppHandle) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let clip = s.clip_hotkey.clone();
    let vod = s.vod_hotkey.clone();
    if let Err(e) = gs.on_shortcut(clip.as_str(), |app, _sc, ev| {
        if ev.state() == ShortcutState::Pressed {
            save_clip_inner(app);
        }
    }) {
        log::warn!("could not register clip hotkey {clip}: {e}");
    }
    if let Err(e) = gs.on_shortcut(vod.as_str(), |app, _sc, ev| {
        if ev.state() == ShortcutState::Pressed {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = toggle_vod_inner(&app);
            });
        }
    }) {
        log::warn!("could not register VOD hotkey {vod}: {e}");
    }
}

/// Background loop: start/stop the buffer (and VOD) when Valorant opens/closes.
fn spawn_game_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut w = game::Watcher::new();
        let mut was_running = false;
        loop {
            let running = w.valorant_running();
            let st = app.state::<AppState>();
            if st.quitting.load(Ordering::SeqCst) {
                break;
            }
            // Watchdog: if capture died mid-game (alt-tab into exclusive fullscreen,
            // resolution change, driver hiccup), bring it back without losing the VOD.
            if running && was_running && st.auto_started.load(Ordering::SeqCst) {
                let alive = st.recorder.lock().unwrap().is_running();
                if !alive {
                    let _ = start_buffer_inner(&app);
                }
            }
            if running != was_running {
                st.recorder.lock().unwrap().status.game_running = running;
                let s = st.settings.lock().unwrap().clone();
                if running && s.auto_replay {
                    if start_buffer_inner(&app).is_ok() {
                        st.auto_started.store(true, Ordering::SeqCst);
                        if s.auto_vod {
                            st.recorder.lock().unwrap().start_vod();
                        }
                    }
                } else if !running && st.auto_started.swap(false, Ordering::SeqCst) {
                    stop_buffer_inner(&app);
                }
                emit_status(&app);
                was_running = running;
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}

// ---------------------------------------------------------------- window / tray

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    // The window is destroyed when closed so the webview frees its memory while
    // you play; rebuild it on demand.
    let _ = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("FiveStack")
        .inner_size(1280.0, 800.0)
        .min_inner_size(960.0, 600.0)
        .build();
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open FiveStack", true, None::<&str>)?;
    let clip = MenuItem::with_id(app, "clip", "Save clip", true, None::<&str>)?;
    let buffer = MenuItem::with_id(app, "buffer", "Start / stop replay buffer", true, None::<&str>)?;
    let vod = MenuItem::with_id(app, "vod", "Start / stop VOD recording", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &sep, &clip, &buffer, &vod, &sep, &quit])?;
    TrayIconBuilder::with_id("tray")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("FiveStack")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_main_window(app),
            "clip" => save_clip_inner(app),
            "buffer" => {
                let app = app.clone();
                std::thread::spawn(move || {
                    let running = app.state::<AppState>().recorder.lock().unwrap().is_running();
                    if running {
                        stop_buffer_inner(&app);
                    } else {
                        let _ = start_buffer_inner(&app);
                    }
                });
            }
            "vod" => {
                let app = app.clone();
                std::thread::spawn(move || {
                    let _ = toggle_vod_inner(&app);
                });
            }
            "quit" => {
                let app = app.clone();
                std::thread::spawn(move || {
                    app.state::<AppState>().quitting.store(true, Ordering::SeqCst);
                    stop_buffer_inner(&app);
                    app.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn allow_media_dirs(app: &AppHandle, s: &Settings) {
    let scope = app.asset_protocol_scope();
    for d in [&s.clips_dir, &s.vods_dir] {
        let _ = std::fs::create_dir_all(d);
        let _ = scope.allow_directory(d, true);
    }
}

// ---------------------------------------------------------------- commands

#[tauri::command]
fn get_settings(state: tauri::State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(app: AppHandle, state: tauri::State<AppState>, new: Settings) -> CmdResult<Settings> {
    let old = state.settings.lock().unwrap().clone();
    let mut new = new;
    if new.encoder != old.encoder || new.monitor != old.monitor {
        new.detected_encoder = None;
    }
    new.replay_seconds = new.replay_seconds.clamp(5, 300);
    new.fps = new.fps.clamp(24, 144);
    new.bitrate_mbps = new.bitrate_mbps.clamp(2, 100);
    settings::save(&app, &new).map_err(err)?;
    *state.settings.lock().unwrap() = new.clone();
    allow_media_dirs(&app, &new);
    if new.clip_hotkey != old.clip_hotkey || new.vod_hotkey != old.vod_hotkey {
        register_hotkeys(&app);
    }
    {
        use tauri_plugin_autostart::ManagerExt;
        let al = app.autolaunch();
        let _ = if new.launch_on_startup { al.enable() } else { al.disable() };
    }
    // Capture settings changed: restart the buffer so they apply (not during a VOD).
    let capture_changed = new.fps != old.fps
        || new.bitrate_mbps != old.bitrate_mbps
        || new.encoder != old.encoder
        || new.monitor != old.monitor
        || new.record_mic != old.record_mic
        || new.record_system_audio != old.record_system_audio
        || new.replay_seconds != old.replay_seconds;
    let (running, vod) = {
        let mut r = state.recorder.lock().unwrap();
        (r.is_running(), r.status.vod_recording)
    };
    if capture_changed && running && !vod {
        let app2 = app.clone();
        std::thread::spawn(move || {
            stop_buffer_inner(&app2);
            let _ = start_buffer_inner(&app2);
        });
    }
    Ok(new)
}

#[tauri::command]
fn get_status(app: AppHandle) -> Status {
    status(&app)
}

#[tauri::command]
async fn start_buffer(app: AppHandle) -> CmdResult<Status> {
    start_buffer_inner(&app).map_err(err)?;
    Ok(status(&app))
}

#[tauri::command]
async fn stop_buffer(app: AppHandle) -> CmdResult<Status> {
    app.state::<AppState>().auto_started.store(false, Ordering::SeqCst);
    stop_buffer_inner(&app);
    Ok(status(&app))
}

#[tauri::command]
fn save_clip(app: AppHandle) {
    save_clip_inner(&app);
}

#[tauri::command]
async fn toggle_vod(app: AppHandle) -> CmdResult<bool> {
    toggle_vod_inner(&app).map_err(err)
}

#[tauri::command]
async fn detect_encoder(app: AppHandle) -> CmdResult<String> {
    let st = app.state::<AppState>();
    let mut s = st.settings.lock().unwrap().clone();
    let enc = ffmpeg::probe_encoder(&s);
    s.detected_encoder = Some(enc);
    settings::save(&app, &s).map_err(err)?;
    *st.settings.lock().unwrap() = s;
    Ok(format!("{enc:?}").to_lowercase())
}

#[tauri::command]
async fn list_media(app: AppHandle, kind: String) -> Vec<library::MediaFile> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let dir = if kind == "vods" { s.vods_dir.clone() } else { s.clips_dir.clone() };
    let files = library::list(&dir);
    // Make thumbnails for anything missing them (e.g. files you dropped in yourself).
    for f in files.iter().filter(|f| f.thumb.is_none()).take(8) {
        let p = PathBuf::from(&f.path);
        let _ = ffmpeg::thumbnail(&s, &p, &library::thumb_path(&p));
    }
    library::list(&dir)
}

fn media_roots(app: &AppHandle) -> (PathBuf, PathBuf) {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    (s.clips_dir, s.vods_dir)
}

#[tauri::command]
fn rename_media(app: AppHandle, path: String, name: String) -> CmdResult<String> {
    let (c, v) = media_roots(&app);
    let p = library::ensure_inside(&PathBuf::from(path), &[&c, &v]).map_err(err)?;
    library::rename(&p, &name).map(|p| p.to_string_lossy().into_owned()).map_err(err)
}

#[tauri::command]
fn delete_media(app: AppHandle, path: String) -> CmdResult<()> {
    let (c, v) = media_roots(&app);
    let p = library::ensure_inside(&PathBuf::from(path), &[&c, &v]).map_err(err)?;
    library::delete(&p).map_err(err)
}

#[tauri::command]
async fn trim_media(app: AppHandle, path: String, start: f64, end: f64) -> CmdResult<String> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let p = library::ensure_inside(&PathBuf::from(path), &[&s.clips_dir, &s.vods_dir]).map_err(err)?;
    if end <= start {
        return Err("end must be after start".into());
    }
    let stem = p.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let out = s.clips_dir.join(format!("{stem} (trim {:.0}-{:.0}).mp4", start, end));
    ffmpeg::trim(&s, &p, start, end, &out).map_err(err)?;
    let _ = ffmpeg::thumbnail(&s, &out, &library::thumb_path(&out));
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
async fn compress_clip(app: AppHandle, path: String, duration: f64, target_mb: f64) -> CmdResult<String> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let p = library::ensure_inside(&PathBuf::from(path), &[&s.clips_dir, &s.vods_dir]).map_err(err)?;
    let enc = s.detected_encoder.unwrap_or(settings::EncoderPref::Cpu);
    let dir = app.path().app_cache_dir().map_err(err)?.join("share");
    std::fs::create_dir_all(&dir).map_err(err)?;
    let out = dir.join(format!("share-{}.mp4", chrono::Local::now().timestamp_millis()));
    let r = ffmpeg::compress(&s, enc, &p, duration, target_mb, &out);
    if r.is_err() && enc != settings::EncoderPref::Cpu {
        // GPU encoder hiccup: fall back to the CPU (only happens when sharing, never in game).
        ffmpeg::compress(&s, settings::EncoderPref::Cpu, &p, duration, target_mb, &out).map_err(err)?;
    } else {
        r.map_err(err)?;
    }
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
async fn upload_file(app: AppHandle, req: upload::UploadRequest) -> CmdResult<()> {
    upload::upload(app, req).await.map_err(err)
}

#[tauri::command]
fn show_in_folder(path: String) -> CmdResult<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path))
            .spawn()
            .map_err(err)?;
    }
    #[cfg(not(windows))]
    let _ = path;
    Ok(())
}

// ---------------------------------------------------------------- entry

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main_window(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let s = settings::load(&handle);
            let segment_dir = handle
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("FiveStack"))
                .join("replay");
            app.manage(AppState {
                settings: Mutex::new(s.clone()),
                recorder: Mutex::new(Recorder::new(segment_dir)),
                quitting: AtomicBool::new(false),
                auto_started: AtomicBool::new(false),
            });
            allow_media_dirs(&handle, &s);
            register_hotkeys(&handle);
            build_tray(&handle)?;
            spawn_game_watcher(handle.clone());
            // Started by Windows at login: stay in the tray.
            if !std::env::args().any(|a| a == "--hidden") {
                show_main_window(&handle);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_status,
            start_buffer,
            stop_buffer,
            save_clip,
            toggle_vod,
            detect_encoder,
            list_media,
            rename_media,
            delete_media,
            trim_media,
            upload_file,
            compress_clip,
            show_in_folder,
        ])
        .build(tauri::generate_context!())
        .expect("error while building FiveStack");

    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            let st = app.state::<AppState>();
            let background = st.settings.lock().unwrap().run_in_background;
            // Closing the window keeps the tray app (hotkeys, buffer) alive.
            if code.is_none() && background && !st.quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            } else {
                stop_buffer_inner(app);
            }
        }
    });
}
