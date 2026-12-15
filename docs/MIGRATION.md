# Перенос Business Office на другой хостинг

Система состоит из трёх частей: **код** (GitHub), **база PostgreSQL** (все данные и все файлы документов — таблица `files`, колонка `data`) и **переменные окружения**. Google Drive — внешняя копия документов, переносить его не нужно.

## Требования

- **PostgreSQL 13 или новее.** Используются только стандартные возможности; `gen_random_uuid()` встроена в PostgreSQL 13+, поэтому расширения не нужны и права на `CREATE EXTENSION` не требуются. На PostgreSQL 12 и старше миграция сама попробует включить `pgcrypto` — такие версии не поддерживаются производителем, их лучше не выбирать.
- Пользователь базы должен иметь право создавать таблицы в схеме `public` (на PostgreSQL 15+ это обычно владелец базы).
- **`pg_dump`/`pg_restore` не старше версии сервера.** Если сервер 17, а `pg_dump` 16, копия не создастся: `pg_dump: error: aborting because of server version mismatch`. Проверить: `pg_dump --version` и `SHOW server_version;` на сервере. Для JSON‑копии (`scripts/backup.ts`) `pg_dump` не нужен.
- Node.js 22 для команд `npx tsx scripts/backup.ts …` (выполнить `npm ci` в папке репозитория).

## Переменные окружения

Запишите значения со старого хостинга (Netlify → Site configuration → Environment variables) в менеджер паролей. Никому не пересылайте.

| Переменная | Нужна | Зачем |
|---|---|---|
| `DATABASE_URL` | да | Строка подключения к PostgreSQL. На Netlify вместо неё может быть `NETLIFY_DATABASE_URL` (расширение Neon) — код понимает обе. |
| `APP_URL` | да, кроме Netlify | Адрес сайта без `/` в конце. На Netlify берётся из `URL` автоматически. От него зависят адрес возврата Google и флаг Secure у cookie. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | для Google Drive и PDF через Google | OAuth‑клиент в Google Cloud Console. |
| `APP_ENCRYPTION_KEY` | желательно | Ключ шифрования токенов Google (`openssl rand -hex 32`). Если не задан, выводится из `GOOGLE_CLIENT_SECRET`. |
| `GOOGLE_REDIRECT_URI` | нет | По умолчанию `APP_URL/api/google/callback`. |
| `PDF_ENGINE` | нет | `google` на serverless (задано в `netlify.toml`); на сервере с LibreOffice не задавать. |
| `SOFFICE_PATH`, `DATA_DIR`, `PORT` | нет | Путь к LibreOffice; папка старых файлов (до 10.12.2026 файлы лежали на диске); порт (3000). |
| `POSTGRES_PASSWORD` | только docker-compose | Пароль базы в контейнере. |
| `BACKUP_DATABASE_URL`, `BACKUP_PASSPHRASE` | для ежедневной копии | Секреты GitHub Actions (не переменные сайта). При смене базы обновите `BACKUP_DATABASE_URL`. |

## SSL‑подключение к базе

Сайт подключается через библиотеку `pg`. В ней **`sslmode=require` означает полную проверку сертификата** (как `verify-full` в psql): сертификат сервера должен быть подписан доверенным центром и совпадать с именем хоста.

- **Neon, Supabase и другие провайдеры с публичным сертификатом:** строка `…?sslmode=require` работает как есть (в логах будет предупреждение `pg` об этом режиме — оно безвредно). В будущей версии `pg` 9 значение `require` станет слабее (без проверки сертификата), поэтому для новых строк лучше сразу писать `sslmode=verify-full` — поведение то же.
- **Провайдер со своим корневым сертификатом (CA)** — часто у облаков в РК, Yandex Cloud, Aiven, своего сервера: без CA подключение упадёт с ошибкой вида `unable to verify the first certificate`, `self-signed certificate in certificate chain` или `unable to get local issuer certificate`. Скачайте CA у провайдера и укажите путь к файлу:
  `postgres://user:pass@host:5432/db?sslmode=verify-full&sslrootcert=/путь/к/ca.pem`
  Это работает там, где файл есть на диске: свой сервер, Docker (положите файл в том или образ), компьютер для команд `backup.ts`/`backup.sh`. На Netlify файл в функции не попадает — для Netlify выбирайте провайдера с публичным сертификатом.
- **`sslmode=no-verify` — только как временная диагностика.** Соединение остаётся зашифрованным, но сертификат сервера не проверяется. Подменивший сервер (атака «человек посередине») получит пароль базы и все данные. Не используйте его как постоянное решение; правильный путь — `sslrootcert`.
- База в той же частной сети или контейнере (docker-compose) — SSL не нужен, строка без `sslmode`.

Те же правила действуют для `BACKUP_DATABASE_URL`. Для `pg_dump`/`psql` (libpq) `sslmode=require` шифрует без проверки сертификата; для проверки используйте `sslmode=verify-full` и `sslrootcert`.

## Копии для переноса

Есть два вида копии; для переезда сделайте обе.

1. **JSON‑копия** (основная, её же каждую ночь делает GitHub Actions): `DATABASE_URL=<старая база> npx tsx scripts/backup.ts export ./backups` → `business-office-….json.gz`. Содержит все таблицы и файлы документов, пользователей с хэшами паролей. **Не содержит** токены Google (намеренно), сессии входа, попытки входа. Восстановление только добавляет недостающее и не зависит от версии PostgreSQL.
2. **Полный дамп** `pg_dump`: `DATABASE_URL=<старая база> BACKUP_PASSPHRASE=<пароль> sh scripts/backup.sh ./backups` → `db-….dump.gpg` (зашифрован AES‑256, пароль храните отдельно). Содержит всё, включая сессии и зашифрованные токены Google.

## Восстановление базы

Восстанавливайте только в **новую пустую** базу. Старую не удаляйте, пока новая не проработает неделю.

**Из JSON‑копии (рекомендуется):**
1. Создать таблицы: `DATABASE_URL=<новая> npx tsx scripts/backup.ts migrate` (или открыть сайт с новой базой один раз, не проходя настройку администратора).
2. Проверка без записи: `DATABASE_URL=<новая> npx tsx scripts/backup.ts restore backups/<файл>.json.gz`.
3. Запись: то же с `--apply`. Копию из GitHub Actions сначала расшифровать: `gpg -d файл.json.gz.gpg > файл.json.gz`.
4. `DATABASE_URL=<новая> npx tsx scripts/backup.ts check` — все строки «OK».
5. **Заново подключить Google:** войти владельцем → Google Drive → Подключить. Токены Google в JSON‑копию не входят, поэтому без этого не будут работать синхронизация с Drive, PDF через Google и распознавание. Документы, файлы и номера при этом не теряются.

**Из дампа `pg_dump`:**
1. `gpg -d db-….dump.gpg > db.dump`
2. `pg_restore --no-owner --no-acl -d "<новая база>" db.dump` (`pg_restore` не старше версии нового сервера).
3. `DATABASE_URL=<новая> npx tsx scripts/backup.ts check`.
4. Google остаётся подключённым, только если на новом хостинге тот же `APP_ENCRYPTION_KEY` (или, если он не задан, тот же `GOOGLE_CLIENT_SECRET`). Иначе подключите Google заново, как в п. 5 выше.

Номера документов продолжатся с тех же значений: счётчики хранятся в таблице `number_sequences` и переносятся обоими способами.

## Вариант А. Свой сервер / VPS / мини‑ПК с внешним SSD (Docker)

1. Установить Docker. `git clone` репозитория, `cp .env.example .env`, заполнить `APP_URL`, `POSTGRES_PASSWORD`, `APP_ENCRYPTION_KEY` (тот же, что был, или тот же `GOOGLE_CLIENT_SECRET`), `GOOGLE_CLIENT_ID/SECRET`.
2. Хранение на внешнем SSD: в `docker-compose.yml` заменить том `pgdata` на путь SSD, например `- /mnt/ssd/bo-db:/var/lib/postgresql/data`.
3. `docker compose up -d --build` → открыть сайт один раз (таблицы создадутся), **не** проходить настройку администратора.
4. Перенести данные — раздел «Восстановление базы» выше, с `DATABASE_URL=postgres://docoffice:<пароль>@localhost:5432/docoffice`. Пользователи и пароли переносятся из копии.
5. В Google Cloud Console → OAuth client добавить новый redirect URI `https://<новый-адрес>/api/google/callback`, затем подключить Google заново, если нужно.
6. HTTPS: поставить перед контейнером Caddy или Nginx с Let's Encrypt (порт 3000).
7. PDF на своём сервере делает LibreOffice (уже в Docker‑образе) — Google для PDF не нужен.

## Вариант Б. Другой облачный PostgreSQL (база отдельно, сайт на Netlify)

1. Создать базу PostgreSQL 13+ у нового провайдера (с публичным SSL‑сертификатом, см. раздел SSL).
2. Восстановить данные — раздел «Восстановление базы».
3. В Netlify → Environment variables заменить `DATABASE_URL` (только контекст Production), сделать redeploy. В GitHub → Secrets заменить `BACKUP_DATABASE_URL`.
4. Старую базу не удалять, пока новая не проверена в работе неделю.

## Вариант В. Другой хостинг для сайта (Vercel/Render/свой Node.js)

Нужен Node.js 22: `npm ci && npm run build && npm start` (порт `PORT`, по умолчанию 3000) с переменными из таблицы выше. Без LibreOffice задайте `PDF_ENGINE=google` и подключите Google. Добавьте новый redirect URI в Google Cloud Console.

## Проверка после переноса

Войти владельцем → открыть несколько документов и скачать PDF → Финансы (суммы совпадают со старым сайтом) → Настройки → «Проверить» целостность → создать тестовый черновик и удалить его. Номера документов продолжатся с тех же значений.
