#!/bin/sh
# Полная резервная копия базы PostgreSQL через pg_dump (все таблицы, включая файлы документов, пользователей,
# сессии и зашифрованные токены Google). Файлы документов хранятся в базе (files.data), поэтому отдельный архив
# папки не нужен; папка DATA_DIR архивируется только если она задана и в ней остались файлы старых установок.
#
# Использование:
#   DATABASE_URL=... BACKUP_PASSPHRASE=... sh scripts/backup.sh [/путь/к/папке]      (по умолчанию ./backups)
# Результат: db-ГГГГММДД-ЧЧММСС.dump.gpg (и files-….tar.gz.gpg, если есть DATA_DIR/files).
# Без BACKUP_PASSPHRASE скрипт остановится: копия содержит хэши паролей и токены. Для копии без шифрования
# (например, тестовой) явно задайте BACKUP_NO_ENCRYPT=1.
#
# Расшифровка: gpg -d db-….dump.gpg > db.dump
# Восстановление в ПУСТУЮ базу: pg_restore --no-owner --no-acl -d "$NEW_DATABASE_URL" db.dump   (см. docs/MIGRATION.md)
# pg_dump должен быть той же или более новой основной версии, что и сервер PostgreSQL.
#
# Ежедневная копия в GitHub Actions использует scripts/backup.ts (формат .json.gz), этот скрипт её не заменяет.
set -eu

: "${DATABASE_URL:?Задайте DATABASE_URL}"
DEST="${1:-./backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
ENCRYPT=1
if [ "${BACKUP_NO_ENCRYPT:-}" = "1" ]; then
  ENCRYPT=0
  echo "Внимание: копия будет НЕ зашифрована (BACKUP_NO_ENCRYPT=1)." >&2
elif [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "Задайте BACKUP_PASSPHRASE (пароль шифрования копии) или явно BACKUP_NO_ENCRYPT=1." >&2
  exit 1
fi
if [ "$ENCRYPT" = "1" ] && ! command -v gpg >/dev/null 2>&1; then
  echo "Не найден gpg — установите его или задайте BACKUP_NO_ENCRYPT=1." >&2
  exit 1
fi

umask 077
mkdir -p "$DEST"

# Шифрует файл и удаляет незашифрованный. Пароль передаётся через stdin, а не аргументом (не виден в списке процессов).
encrypt_file() {
  printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 0 \
    --symmetric --cipher-algo AES256 -o "$1.gpg" "$1"
  rm -f "$1"
}

DUMP="$DEST/db-$STAMP.dump"
# Строка подключения передаётся через переменную окружения и в вывод не попадает.
if ! pg_dump --no-owner --no-acl --format=custom --file="$DUMP" --dbname="$DATABASE_URL"; then
  rm -f "$DUMP"
  echo "pg_dump завершился с ошибкой (частая причина: pg_dump старее версии сервера)." >&2
  exit 1
fi
OUT="$DUMP"
if [ "$ENCRYPT" = "1" ]; then encrypt_file "$DUMP"; OUT="$DUMP.gpg"; fi
echo "База: $OUT"

# Файлы старых установок, которые до 10.12.2026 хранились на диске (files.storage_key).
if [ -n "${DATA_DIR:-}" ] && [ -d "$DATA_DIR/files" ] && [ -n "$(ls -A "$DATA_DIR/files" 2>/dev/null)" ]; then
  ARCH="$DEST/files-$STAMP.tar.gz"
  tar -czf "$ARCH" -C "$DATA_DIR" files
  if [ "$ENCRYPT" = "1" ]; then encrypt_file "$ARCH"; ARCH="$ARCH.gpg"; fi
  echo "Файлы с диска: $ARCH"
fi
echo "Готово."
