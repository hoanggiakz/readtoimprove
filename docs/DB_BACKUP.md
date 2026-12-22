# Database backups

Neon's Free plan can only restore the last 6 hours. To cover older mistakes, the
`Database backup` workflow (`.github/workflows/db-backup.yml`) dumps the
production database every day at 02:00 Vietnam time and keeps each dump for 30
days as a workflow artifact.

The repository is public, and anyone signed in to GitHub can download its
artifacts. So the dump is encrypted with a passphrase (GPG, AES-256) before it
is uploaded. Without the passphrase the file is unreadable.

## One-time setup

Add two repository secrets (GitHub → Settings → Secrets and variables →
Actions → New repository secret):

| Secret | Value |
|---|---|
| `BACKUP_DATABASE_URL` | The **direct** (unpooled) connection string of the production branch, the same value as `DATABASE_URL_UNPOOLED` in Vercel. The pooled URL does not work with `pg_dump`. |
| `BACKUP_PASSPHRASE` | A random passphrase of at least 24 characters. Keep a copy in your password manager: without it no backup can be restored. |

To make a passphrase and copy it to the clipboard without showing it (PowerShell):

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
```

Then run the workflow once by hand (Actions → Database backup → Run workflow)
and check that it ends green.

## What each run does

1. `pg_dump` 18 (in the `postgres:18-alpine` container, to match the Neon
   server) writes a custom-format dump.
2. The dump is encrypted as it is written. The plain dump never touches disk.
3. The script decrypts the file again and lists its contents with
   `pg_restore --list`. If the file has no table data, the run fails.
4. The `.dump.gpg` file and its `.sha256` are uploaded as artifact
   `db-backup-<run id>`.

A failed run sends you GitHub's usual failure email.

GitHub turns off scheduled workflows in a public repository after 60 days with
no commits. If that happens, GitHub emails you and the workflow page shows a
button to turn it back on.

## Restore

Never restore over the production branch directly. Restore into a new branch,
check it, then switch the app to it.

1. Download the artifact from the run you want (Actions → Database backup →
   run → Artifacts) and unzip it.
2. Check the file: `sha256sum -c readtoimprove-*.dump.gpg.sha256`
3. In the Neon console, create a branch (for example `restore-2026-12-22`) and a
   new empty database on it (for example `restored`). Copy that database's
   direct connection string.
4. Decrypt and restore (Git Bash, with Docker running; GPG asks for the
   passphrase):

   ```bash
   gpg --decrypt readtoimprove-YYYYMMDDTHHMMSSZ.dump.gpg \
     | docker run --rm -i -e PGURL="<direct URL of the new database>" postgres:18-alpine \
         sh -c 'pg_restore --no-owner --no-privileges --exit-on-error --dbname="$PGURL"'
   ```

5. Check the data in the new database (row counts, the latest articles).
6. To put it live: set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel to
   the new database (pooled and direct), redeploy, and update the
   `BACKUP_DATABASE_URL` secret.

## Backup by hand

The same script runs locally (Git Bash, Docker and GPG needed):

```bash
BACKUP_DATABASE_URL='<direct URL>' BACKUP_PASSPHRASE='<passphrase>' bash scripts/db-backup.sh
```

The files go to `backups/`, which git ignores.
