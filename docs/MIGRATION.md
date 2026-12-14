# Перенос Business Office на другой хостинг

Система состоит из трёх частей: **код** (GitHub), **база PostgreSQL** (все данные и все файлы), **переменные окружения**. Google Drive — внешняя копия документов, переносить его не нужно.

## Что подготовить

- Свежая полная копия: `DATABASE_URL=<старая база> npx tsx scripts/backup.ts export ./backups`.
- Значения переменных со старого хостинга: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_ENCRYPTION_KEY` (если задан). Если ключ шифрования изменится, Google Drive нужно будет подключить заново (Google Drive → Подключить) — данные не теряются.
- Для домена `.kz`: сервер должен физически находиться в РК (правила KazNIC) — выбирайте хостинг в Казахстане.

## Вариант А. Свой сервер / VPS / мини‑ПК с внешним SSD (Docker)

1. Установить Docker. `git clone` репозитория, `cp .env.example .env`, заполнить `APP_URL`, `POSTGRES_PASSWORD`, `APP_ENCRYPTION_KEY` (или тот же `GOOGLE_CLIENT_SECRET`), `GOOGLE_CLIENT_ID/SECRET`.
2. Хранение на внешнем SSD: в `docker-compose.yml` заменить том `pgdata` на путь SSD, например `- /mnt/ssd/bo-db:/var/lib/postgresql/data`.
3. `docker compose up -d --build` → открыть сайт один раз (таблицы создадутся), **не** проходить настройку администратора.
4. Перенести данные: `DATABASE_URL=postgres://docoffice:<пароль>@localhost:5432/docoffice npx tsx scripts/backup.ts restore backups/<файл>.json.gz` (проверка), затем то же с `--apply`. Пользователи и пароли переносятся из копии.
5. `npx tsx scripts/backup.ts check` — все проверки «OK».
6. В Google Cloud Console → OAuth client добавить новый redirect URI `https://<новый-адрес>/api/google/callback`.
7. HTTPS: поставить перед контейнером Caddy или Nginx с Let's Encrypt (порт 3000).
8. PDF на своём сервере делает LibreOffice (уже в Docker‑образе) — Google для PDF не нужен.

## Вариант Б. Другой облачный PostgreSQL (база отдельно, сайт на Netlify)

1. Создать базу у нового провайдера.
2. `DATABASE_URL=<новая> npx tsx scripts/backup.ts migrate` (создать таблицы), затем `restore ... --apply`, затем `check`.
3. В Netlify → Environment variables заменить `DATABASE_URL`, сделать redeploy.
4. Старую базу не удалять, пока новая не проверена в работе неделю.

## Вариант В. Другой хостинг для сайта (Vercel/Render/свой Node.js)

Нужен Node.js 22: `npm ci && npm run build && npm start` (порт `PORT`, по умолчанию 3000) с теми же переменными. Без LibreOffice задайте `PDF_ENGINE=google` и подключите Google.

## Проверка после переноса

Войти владельцем → открыть несколько документов и скачать PDF → Финансы (суммы совпадают со старым сайтом) → Настройки → «Проверить» целостность → создать тестовый черновик и удалить его. Номера документов продолжатся с тех же значений.
