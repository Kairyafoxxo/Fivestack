# One-time setup

Two steps, about 5 minutes. After that, releasing is one command and your friends just install the `.exe`.

There's no server or database to set up: teams sync peer-to-peer.

## 1. Make the repo public

GitHub only lets the auto updater and your friends download release files from a **public** repo.

GitHub → this repo → **Settings** → **General** → scroll to **Danger Zone** → **Change visibility** → **Public**.

Nothing secret is in the code. The signing key below goes in GitHub Secrets, which stay private.

## 2. Add the update signing key

Every update is signed, so nobody can push a fake update to your friends.

GitHub → this repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Name | Value |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | The whole contents of the key file you were given (`TAURI_SIGNING_PRIVATE_KEY.txt`) |

The key has no password, so you don't need `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

**Keep a copy of that key somewhere safe (a password manager is ideal), then delete the file.** If you lose it, installed copies can't auto-update to builds signed with a new key.

## 3. Build the first release

GitHub → **Actions** → **Release** → **Run workflow**. In about 10 to 15 minutes a release called **FiveStack v0.1.0** shows up on the Releases page with the installer.

To ship an update later: `npm run release -- 0.1.1`. Or bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and push a `v0.1.1` tag. Everyone's app offers the update on next launch.

## Making your PC the always-on copy

Every teammate keeps a full copy of the team's plans, lineups, notes and screenshots, and apps sync whenever two of you are online. To keep everything available 24/7, leave FiveStack running on a PC that stays on:

- **Settings → Start with Windows**: on
- **Settings → Keep running in the tray when closed**: on (the default)
- Windows **Power & sleep → Sleep: Never**

The tray app syncs in the background with no window open and doesn't affect games.

If you'd rather use another machine (a Raspberry Pi, an old laptop or a free cloud VM), download `fivestack-seed` from the Releases page and run:

```
fivestack-seed join FS-YOURINVITECODE
```

After that, just `fivestack-seed` keeps it running. It shows up in the team list as "Always-on seed".

## First launch on each PC

- **SmartScreen:** the installer isn't code-signed (a certificate costs money), so Windows may say **"Windows protected your PC"**. Click **More info** → **Run anyway**. This only happens on install, not on updates.
- **Firewall:** if Windows asks whether FiveStack may use the network, click **Allow**. That's what lets teammates sync directly.
