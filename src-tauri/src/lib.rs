mod audio;
mod ffmpeg;
mod game;
mod library;
mod recorder;
mod settings;

use fivestack_sync as sync;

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
        let p = ffmpeg::probe_encoder(&s);
        st.recorder.lock().unwrap().status.probe_log = p.log;
        // Only remember a working GPU encoder; a CPU result may just mean the
        // probe ran at a bad moment (e.g. a locked screen), so try again next time.
        if p.encoder != settings::EncoderPref::Cpu {
            s.detected_encoder = Some(p.encoder);
            s.encoder_mode = p.mode;
            *st.settings.lock().unwrap() = s.clone();
            let _ = settings::save(app, &s);
        } else {
            s.detected_encoder = Some(settings::EncoderPref::Cpu);
        }
    }
    st.recorder.lock().unwrap().status.wanted = true;
    let r = st.recorder.lock().unwrap().start(&s);
    if let Err(e) = &r {
        st.recorder.lock().unwrap().status.last_error = Some(e.to_string());
    }
    emit_status(app);
    r
}

/// Thumbnail, storage limit, and tell the UI.
fn after_vod_saved(app: &AppHandle, s: &Settings, out: &std::path::Path) {
    let _ = ffmpeg::thumbnail(s, out, &library::thumb_path(out));
    if s.vod_limit_gb > 0 {
        let removed = library::prune_vods(&s.vods_dir, s.vod_limit_gb as u64 * 1024 * 1024 * 1024);
        if !removed.is_empty() {
            log::info!("storage limit: removed {} old VODs", removed.len());
        }
    }
    let _ = app.emit("vod-saved", out.to_string_lossy().to_string());
    emit_status(app);
}

fn mark_inner(app: &AppHandle) {
    let st = app.state::<AppState>();
    let t = st.recorder.lock().unwrap().mark();
    let sound = st.settings.lock().unwrap().clip_sound;
    if sound {
        beep(t.is_some());
    }
    if let Some(t) = t {
        let _ = app.emit("vod-marked", t);
    }
}

fn stop_buffer_inner(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let vod = {
        let mut r = st.recorder.lock().unwrap();
        r.status.wanted = false;
        r.stop(&s)
    };
    if let Some(v) = vod {
        after_vod_saved(app, &s, &v);
    }
    emit_status(app);
}

fn save_clip_inner(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let segs = {
        let mut rec = st.recorder.lock().unwrap();
        if !rec.is_running() {
            let why = match rec.status.last_error.clone() {
                Some(e) => format!("The replay buffer isn't running. {e}"),
                None => "The replay buffer isn't running. Start it from the Clips page.".into(),
            };
            drop(rec);
            emit_status(app);
            if s.clip_sound {
                beep(false);
            }
            let _ = app.emit("clip-error", why);
            return;
        }
        // A clip during a VOD is a highlight: mark it on the VOD timeline too.
        let _ = rec.mark();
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
        let job = st.recorder.lock().unwrap().finish_vod(&s);
        emit_status(app);
        let (segs, out, marks) = job?;
        let _ = app.emit("vod-saving", out.to_string_lossy().to_string());
        recorder::build_vod(&s, &segs, &out, &marks)?;
        after_vod_saved(app, &s, &out);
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

/// Registers the clip and VOD hotkeys. Returns a message naming any that could
/// not be registered (an invalid key, or one another program already owns).
fn register_hotkeys(app: &AppHandle) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let clip = s.clip_hotkey.clone();
    let vod = s.vod_hotkey.clone();
    let mark = s.mark_hotkey.clone();
    let mut failed = Vec::new();
    if !mark.is_empty() && (mark.eq_ignore_ascii_case(&clip) || mark.eq_ignore_ascii_case(&vod)) {
        return Err("The mark-moment hotkey has to be different from the clip and VOD keys.".into());
    }
    if !mark.is_empty() {
        if let Err(e) = gs.on_shortcut(mark.as_str(), |app, _sc, ev| {
            if ev.state() == ShortcutState::Pressed {
                mark_inner(app);
            }
        }) {
            log::warn!("could not register mark hotkey {mark}: {e}");
            failed.push(format!("mark hotkey {mark}"));
        }
    }
    if clip.eq_ignore_ascii_case(&vod) {
        return Err("The clip and VOD hotkeys can't be the same key.".into());
    }
    if let Err(e) = gs.on_shortcut(clip.as_str(), |app, _sc, ev| {
        if ev.state() == ShortcutState::Pressed {
            save_clip_inner(app);
        }
    }) {
        log::warn!("could not register clip hotkey {clip}: {e}");
        failed.push(format!("clip hotkey {clip}"));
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
        failed.push(format!("VOD hotkey {vod}"));
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "Couldn't use the {}. Another program may already use it, so pick a different key.",
            failed.join(" or ")
        ))
    }
}

/// Background loop: start/stop the buffer (and VOD) when Valorant opens/closes.
fn spawn_game_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut w = game::Watcher::new();
        let mut was_running = false;
        let mut restarts: Vec<std::time::Instant> = Vec::new();
        loop {
            let running = w.valorant_running();
            let st = app.state::<AppState>();
            if st.quitting.load(Ordering::SeqCst) {
                break;
            }
            // Watchdog: if capture died mid-game (alt-tab into exclusive fullscreen,
            // resolution change, driver hiccup), bring it back without losing the VOD.
            {
                let (alive, wanted, buffering_flag) = {
                    let mut r = st.recorder.lock().unwrap();
                    let flag = r.status.buffering;
                    (r.is_running(), r.status.wanted, flag)
                };
                if !alive && buffering_flag {
                    emit_status(&app);
                }
                if !alive && wanted {
                    // Back off if it keeps dying so a broken setup doesn't spin.
                    let now = std::time::Instant::now();
                    restarts.retain(|t: &std::time::Instant| now.duration_since(*t) < Duration::from_secs(120));
                    if restarts.len() < 5 {
                        restarts.push(now);
                        let _ = start_buffer_inner(&app);
                    } else {
                        let mut r = st.recorder.lock().unwrap();
                        r.status.wanted = false;
                        let e = r.status.last_error.clone().unwrap_or_default();
                        r.status.last_error = Some(format!("Capture keeps stopping, so it's paused. {e}"));
                        drop(r);
                        emit_status(&app);
                    }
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
        // Tauri's own file-drop handler swallows HTML drag and drop on Windows,
        // which breaks dragging agents/abilities onto the planner.
        .disable_drag_drop_handler()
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

#[derive(serde::Serialize)]
struct AudioDevices {
    outputs: Vec<String>,
    inputs: Vec<String>,
}

#[tauri::command]
async fn list_audio_devices() -> AudioDevices {
    let (outputs, inputs) = tauri::async_runtime::spawn_blocking(audio::list_devices).await.unwrap_or_default();
    AudioDevices { outputs, inputs }
}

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
    *state.settings.lock().unwrap() = new.clone();
    if new.clip_hotkey != old.clip_hotkey || new.vod_hotkey != old.vod_hotkey || new.mark_hotkey != old.mark_hotkey {
        if let Err(msg) = register_hotkeys(&app) {
            // Put the old keys back so the hotkeys keep working.
            {
                let mut cur = state.settings.lock().unwrap();
                cur.clip_hotkey = old.clip_hotkey.clone();
                cur.vod_hotkey = old.vod_hotkey.clone();
                cur.mark_hotkey = old.mark_hotkey.clone();
            }
            let _ = register_hotkeys(&app);
            return Err(msg);
        }
    }
    settings::save(&app, &new).map_err(err)?;
    allow_media_dirs(&app, &new);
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
        || new.output_device != old.output_device
        || new.mic_device != old.mic_device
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
    let p = tauri::async_runtime::spawn_blocking(move || {
        let p = ffmpeg::probe_encoder(&s);
        s.detected_encoder = Some(p.encoder);
        s.encoder_mode = p.mode;
        (p, s)
    })
    .await
    .map_err(err)?;
    let (p, s) = p;
    settings::save(&app, &s).map_err(err)?;
    *st.settings.lock().unwrap() = s;
    st.recorder.lock().unwrap().status.probe_log = p.log;
    emit_status(&app);
    Ok(format!("{:?}", p.encoder).to_lowercase())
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
async fn trim_media(app: AppHandle, path: String, start: f64, end: f64, exact: Option<bool>) -> CmdResult<String> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let p = library::ensure_inside(&PathBuf::from(path), &[&s.clips_dir, &s.vods_dir]).map_err(err)?;
    if end <= start {
        return Err("The end has to be after the start.".into());
    }
    let stem = p.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let out = s.clips_dir.join(format!("{stem} (cut {}-{}).mp4", mmss(start), mmss(end)));
    // Exact cuts re-encode just the selection; fine for clips and short VOD
    // excerpts. Long selections use the instant keyframe cut.
    let exact = exact.unwrap_or(end - start <= 180.0);
    let (s2, p2, out2) = (s.clone(), p.clone(), out.clone());
    tauri::async_runtime::spawn_blocking(move || {
        if exact {
            ffmpeg::trim_exact(&s2, &p2, start, end, &out2)
        } else {
            ffmpeg::trim(&s2, &p2, start, end, &out2)
        }
    })
    .await
    .map_err(err)?
    .map_err(err)?;
    let _ = ffmpeg::thumbnail(&s, &out, &library::thumb_path(&out));
    Ok(out.to_string_lossy().into_owned())
}

fn mmss(t: f64) -> String {
    let t = t.max(0.0) as u64;
    format!("{}m{:02}s", t / 60, t % 60)
}

/// Make a copy small enough for Discord (default 10 MB).
#[tauri::command]
async fn export_small(app: AppHandle, path: String, target_mb: Option<f64>) -> CmdResult<String> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let p = library::ensure_inside(&PathBuf::from(path), &[&s.clips_dir, &s.vods_dir]).map_err(err)?;
    let mb = target_mb.unwrap_or(10.0).clamp(5.0, 500.0);
    let stem = p.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let out = s.clips_dir.join(format!("{stem} (Discord {mb:.0}MB).mp4"));
    let (s2, p2, out2) = (s.clone(), p.clone(), out.clone());
    tauri::async_runtime::spawn_blocking(move || ffmpeg::export_small(&s2, &p2, mb, &out2)).await.map_err(err)?.map_err(err)?;
    let _ = ffmpeg::thumbnail(&s, &out, &library::thumb_path(&out));
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
fn media_markers(app: AppHandle, path: String) -> CmdResult<Vec<f64>> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let p = library::ensure_inside(&PathBuf::from(path), &[&s.clips_dir, &s.vods_dir]).map_err(err)?;
    Ok(library::read_markers(&p))
}

// ---------------------------------------------------------------- p2p team sync

type HubState<'a> = tauri::State<'a, std::sync::Arc<sync::Hub>>;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct P2pInfo {
    me: String,
    teams: Vec<sync::TeamInfo>,
    net: sync::NetStatus,
}

#[tauri::command]
async fn p2p_info(hub: HubState<'_>) -> CmdResult<P2pInfo> {
    Ok(P2pInfo { me: hub.me().to_string(), teams: hub.teams().await, net: hub.net() })
}

#[tauri::command]
async fn set_display_name(app: AppHandle, hub: HubState<'_>, name: String) -> CmdResult<()> {
    let name = name.trim().chars().take(32).collect::<String>();
    {
        let st = app.state::<AppState>();
        let mut s = st.settings.lock().unwrap();
        s.display_name = name.clone();
        settings::save(&app, &s).map_err(err)?;
    }
    hub.set_name(&name).await.map_err(err)
}

fn my_name(app: &AppHandle) -> String {
    let n = app.state::<AppState>().settings.lock().unwrap().display_name.clone();
    if n.is_empty() { "player".into() } else { n }
}

#[tauri::command]
async fn team_create(app: AppHandle, hub: HubState<'_>, name: String) -> CmdResult<String> {
    if name.trim().is_empty() {
        return Err("Give the team a name".into());
    }
    hub.create_team(&name, &my_name(&app)).await.map_err(err)
}

#[tauri::command]
async fn team_join(app: AppHandle, hub: HubState<'_>, ticket: String) -> CmdResult<String> {
    let hub = hub.inner().clone();
    hub.join(&ticket, &my_name(&app)).await.map_err(err)
}

#[tauri::command]
async fn team_invite(hub: HubState<'_>, team: String) -> CmdResult<String> {
    hub.invite(&team).await.map_err(err)
}

#[tauri::command]
async fn team_leave(hub: HubState<'_>, team: String) -> CmdResult<()> {
    hub.leave(&team).await.map_err(err)
}

#[tauri::command]
async fn db_list(hub: HubState<'_>, team: String, collection: String) -> CmdResult<Vec<sync::Record>> {
    Ok(hub.list(&team, &collection).await)
}

#[tauri::command]
async fn db_put(hub: HubState<'_>, team: String, collection: String, id: String, value: serde_json::Value) -> CmdResult<sync::Record> {
    if value.is_null() {
        return Err("use db_delete".into());
    }
    hub.put(&team, &collection, &id, value).await.map_err(err)
}

#[tauri::command]
async fn db_delete(hub: HubState<'_>, team: String, collection: String, id: String) -> CmdResult<()> {
    hub.delete(&team, &collection, &id).await.map_err(err)
}

#[tauri::command]
async fn blob_put(hub: HubState<'_>, team: String, data: String, ext: String) -> CmdResult<String> {
    use data_encoding::BASE64;
    let bytes = BASE64.decode(data.as_bytes()).map_err(err)?;
    hub.put_blob(&team, bytes, &ext).await.map_err(err)
}

#[tauri::command]
fn blob_path(hub: HubState<'_>, hash: String) -> CmdResult<String> {
    if !sync::ensure_blob_name(&hash) {
        return Err("bad blob name".into());
    }
    Ok(hub.blob_dir().join(hash).to_string_lossy().into_owned())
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

fn default_data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("FiveStack"))
        .join("data")
}

fn data_dir(app: &AppHandle, s: &Settings) -> PathBuf {
    s.data_dir.clone().unwrap_or_else(|| default_data_dir(app))
}

fn dir_size(p: &std::path::Path) -> u64 {
    std::fs::read_dir(p)
        .map(|rd| {
            rd.flatten()
                .map(|e| match e.metadata() {
                    Ok(m) if m.is_dir() => dir_size(&e.path()),
                    Ok(m) => m.len(),
                    Err(_) => 0,
                })
                .sum()
        })
        .unwrap_or(0)
}

fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let dst = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &dst)?;
        } else {
            std::fs::copy(e.path(), dst)?;
        }
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DataDirInfo {
    path: String,
    size_bytes: u64,
}

#[tauri::command]
fn data_dir_info(app: AppHandle) -> DataDirInfo {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let d = data_dir(&app, &s);
    DataDirInfo { path: d.to_string_lossy().into_owned(), size_bytes: dir_size(&d) }
}

/// Move team data to another drive, then restart so sync uses the new place.
#[tauri::command]
async fn move_data_dir(app: AppHandle, dir: String) -> CmdResult<()> {
    let s = app.state::<AppState>().settings.lock().unwrap().clone();
    let old = data_dir(&app, &s);
    let new = PathBuf::from(dir).join("FiveStack Data");
    if new == old {
        return Ok(());
    }
    if new.exists() && std::fs::read_dir(&new).map(|mut d| d.next().is_some()).unwrap_or(false) {
        // Already has data (e.g. moving back): use it rather than overwrite.
        if !new.join("node.key").exists() {
            return Err(format!("{} isn't empty", new.display()));
        }
    } else {
        copy_dir(&old, &new).map_err(|e| format!("Couldn't copy data: {e}"))?;
    }
    {
        let st = app.state::<AppState>();
        let mut cur = st.settings.lock().unwrap();
        cur.data_dir = if new == default_data_dir(&app) { None } else { Some(new.clone()) };
        settings::save(&app, &cur).map_err(err)?;
    }
    // Old copy goes to the Recycle Bin rather than being deleted outright.
    let _ = trash::delete(&old);
    app.state::<AppState>().quitting.store(true, Ordering::SeqCst);
    stop_buffer_inner(&app);
    app.restart();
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
            let data_dir = data_dir(&handle, &s);
            let emitter = handle.clone();
            let hub = sync::Hub::new(
                std::sync::Arc::new(move |event: &str, payload: serde_json::Value| {
                    let _ = emitter.emit(event, payload);
                }),
                data_dir,
            );
            let _ = handle.asset_protocol_scope().allow_directory(hub.blob_dir(), false);
            tauri::async_runtime::spawn(hub.clone().run());
            app.manage(hub);
            let _ = register_hotkeys(&handle);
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
            list_audio_devices,
            list_media,
            rename_media,
            delete_media,
            trim_media,
            export_small,
            media_markers,
            show_in_folder,
            p2p_info,
            set_display_name,
            team_create,
            team_join,
            team_invite,
            team_leave,
            db_list,
            db_put,
            db_delete,
            blob_put,
            blob_path,
            data_dir_info,
            move_data_dir,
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
