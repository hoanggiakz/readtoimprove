#!/usr/bin/env bash
# Dump the database to an encrypted file and check that the file restores.
#
# Needs: docker (for pg_dump 18, to match the Neon server), gpg.
# Env:   BACKUP_DATABASE_URL  direct (unpooled) connection string
#        BACKUP_PASSPHRASE    passphrase for gpg symmetric encryption
#        BACKUP_DIR           output folder (default: ./backups)
#
# Output: <BACKUP_DIR>/readtoimprove-<UTC timestamp>.dump.gpg and a .sha256 file.
# The dump is in pg_dump custom format; see docs/DB_BACKUP.md to restore it.
set -euo pipefail

: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 24 ]; then
  echo "BACKUP_PASSPHRASE must be at least 24 characters" >&2
  exit 1
fi

PG_IMAGE="${PG_IMAGE:-postgres:18-alpine}"
BACKUP_DIR="${BACKUP_DIR:-backups}"
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/readtoimprove-$stamp.dump.gpg"
done=0
trap '[ "$done" = 1 ] || rm -f "$out" "$out.sha256"' EXIT

# The passphrase goes to gpg through a file descriptor and the connection
# string to docker through the environment, so neither appears in `ps`.
encrypt() {
  gpg --batch --yes --quiet --pinentry-mode loopback \
    --symmetric --cipher-algo AES256 \
    --passphrase-fd 3 --output "$1" 3<<<"$BACKUP_PASSPHRASE"
}
decrypt() {
  gpg --batch --quiet --pinentry-mode loopback \
    --decrypt --passphrase-fd 3 "$1" 3<<<"$BACKUP_PASSPHRASE"
}

echo "Dumping database to $out"
PGURL="$BACKUP_DATABASE_URL" docker run --rm -i -e PGURL "$PG_IMAGE" \
  sh -c 'exec pg_dump --format=custom --compress=9 --no-owner --no-privileges --dbname="$PGURL"' \
  | encrypt "$out"

echo "Checking that the backup decrypts and lists"
entries="$(decrypt "$out" | docker run --rm -i "$PG_IMAGE" pg_restore --list | grep -c ' TABLE DATA ' || true)"
if [ "$entries" -lt 1 ]; then
  echo "Backup check failed: no table data in $out" >&2
  exit 1
fi

(cd "$BACKUP_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
done=1
echo "OK: $out ($(wc -c < "$out") bytes, $entries tables with data)"
