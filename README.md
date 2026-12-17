# FiveStack

A lightweight Windows app for a Valorant 5-stack that wants to take the game seriously.

- **Clips** like Medal: a replay buffer runs in the background, press **F8** in game and the last 30 seconds are saved.
- **VOD recorder**: record whole sessions automatically when Valorant is open.
- **VOD review**: timestamped notes and drawings on your VODs and your team's, synced live.
- **Strat planner**: every map with callouts, drag agents and utility on, draw arrows, smokes and paths, split a round into steps. Your whole team edits the same plan live.
- **Lineup library**: folders and subfolders, filter by map, agent, side and site, see every lineup on the map, attach screenshots, clips or YouTube links.
- **Team sharing, peer-to-peer**: make a team, send your stack the invite code, and everyone adds their own lineups, plans and reviews. No server, no accounts: every teammate keeps a full copy and apps sync directly (encrypted) whenever two of you are online. Leave one PC running in the tray for a 24/7 copy.
- **Clips and VODs stay on your drive.** Share one by uploading it to YouTube as unlisted and pasting the link; the team gets live timestamped notes on it.
- **Auto updates**: the app updates itself from GitHub Releases.

## Why it doesn't cost you FPS

- **No overlay and nothing touches the game.** FiveStack never injects into Valorant, never reads its memory and never draws on top of it. It only checks every 5 seconds whether `VALORANT-Win64-Shipping.exe` is running.
- **GPU-side capture.** The screen is captured with DXGI Desktop Duplication and frames stay in GPU memory.
- **Dedicated encoder chip.** Video goes straight to your GPU's hardware encoder (NVIDIA NVENC, AMD AMF or Intel Quick Sync). That's separate silicon from the part rendering the game. This is the same method OBS and Medal use.
- **Low priority.** The recorder runs below normal priority, so the game always wins the CPU.
- **Clipping is a file copy.** The buffer is written as 2-second chunks. Saving a clip just joins the last few chunks without re-encoding.
- **Tiny when idle.** Closing the window destroys the UI and keeps only a small tray process (hotkeys and recorder) running.

## Install (for your friends)

Go to the [Releases page](../../releases/latest), download the file ending in `_x64-setup.exe`, and run it. Everything it needs, including the video encoder, is inside that one file. Updates install themselves.

## Setup for the repo owner

See [SETUP.md](SETUP.md). It takes about 5 minutes, once.

## Development

Needs Node 22+, Rust and (on Windows) the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```powershell
npm install
./scripts/fetch-ffmpeg.ps1      # puts ffmpeg next to the app for local builds
npm run tauri dev
```

Release a new version: `npm run release -- 0.2.0`. That bumps the version, tags it and pushes; GitHub Actions builds the installer and publishes it, and every installed copy picks up the update.

## Layout

| Path | What |
| --- | --- |
| `src-tauri/src/recorder.rs` | Replay buffer, clip saving, VOD sessions |
| `src-tauri/src/ffmpeg.rs` | Capture and encoder command lines, encoder auto-detect |
| `src-tauri/src/audio.rs` | Desktop audio (WASAPI loopback) + mic mixing |
| `src-tauri/src/game.rs` | Valorant process detection |
| `src-tauri/src/lib.rs` | Tray, hotkeys, commands, window handling, data folder moves |
| `src/pages/*` | Clips, VODs, Planner, Lineups, Team, Settings |
| `crates/sync` | Peer-to-peer team sync (iroh QUIC, last-writer-wins records, invite tickets) |
| `crates/seed` | Optional headless always-on peer |

## Credits and licences

- Map and agent images come from [valorant-api.com](https://valorant-api.com). FiveStack isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
- The installer bundles an unmodified static [FFmpeg](https://ffmpeg.org) build from [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (GPL). FFmpeg's source is available from those links. FiveStack runs it as a separate program.
