#!/bin/sh
# Резервная копия: база данных + файлы шаблонов/документов.
# Использование: DATABASE_URL=... DATA_DIR=... ./scripts/backup.sh /path/to/backups
set -eu
DEST="${1:-./backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DEST"
pg_dump --no-owner --format=custom "$DATABASE_URL" > "$DEST/db-$STAMP.dump"
tar -czf "$DEST/files-$STAMP.tar.gz" -C "$DATA_DIR" .
echo "Готово: $DEST/db-$STAMP.dump и $DEST/files-$STAMP.tar.gz"
