# One-time setup

You do this once. After that, releasing is one command and your friends just install the `.exe`.

## 1. Make the repo public

GitHub only lets the auto updater and your friends download release files from a **public** repo.

GitHub → this repo → **Settings** → **General** → scroll to **Danger Zone** → **Change visibility** → **Public**.

Nothing secret is in the code. The keys below go in GitHub Secrets, which stay private.

## 2. Add the update signing key

Every update is signed so nobody can push a fake update to your friends.

GitHub → this repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Name | Value |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | The whole contents of the key file you were given (`TAURI_SIGNING_PRIVATE_KEY.txt`) |

The key has no password, so you don't need `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

**Keep a copy of that key somewhere safe (a password manager is ideal) and delete the file afterwards.** If it's lost, installed copies can't auto-update to builds signed with a new key.

## 3. Create the sharing server (Supabase, free)

1. Sign up at [supabase.com](https://supabase.com) and click **New project**. Any name, any region near you, and a strong database password.
2. Open **SQL Editor** → **New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**. It should say "Success".
3. Optional but easier for friends: **Authentication** → **Sign In / Providers** → **Email** → turn off **Confirm email**, so people can sign in right after making an account.
4. Open **Project Settings** → **API** (or the **Connect** button) and copy the **Project URL** and the **anon / public** key.
5. Add two more repository secrets (same place as step 2):

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL, like `https://abcd1234.supabase.co` |
| `SUPABASE_ANON_KEY` | The anon / public key |

The anon key is meant to be public. Row-level security in `schema.sql` is what keeps each team's stuff private.

Free plan limits worth knowing: 1 GB of storage and 50 MB per file. FiveStack automatically compresses clips to fit under 50 MB when you share them. Full-match VODs are too big for that, so for team VOD review upload them to YouTube as **Unlisted** and paste the link. The review tools (notes, drawings, timeline marks) work the same.

## 4. Build the first release

GitHub → **Actions** → **Release** → **Run workflow**. In about 10 to 15 minutes a release called **FiveStack v0.1.0** appears on the Releases page with the installer.

From then on, to ship an update: `npm run release -- 0.1.1` (or bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` and push a `v0.1.1` tag). Everyone's app offers to update on next launch.

## Windows SmartScreen

The installer isn't code-signed (a certificate costs money), so the first time someone runs it Windows may say **"Windows protected your PC"**. Click **More info** → **Run anyway**. This only happens on install, not on updates.
