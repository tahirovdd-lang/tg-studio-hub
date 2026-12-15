# TG Studio Hub — рабочая версия
Частная панель владельца на русском языке. Хостинг: Cloudflare Worker через Sites; постоянная база Cloudflare D1 (DB). Демонстрационные данные не загружаются и не переносятся из браузерного хранилища. Четыре исходных проекта не изменены.

## API
- GET /api/v1/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&project=all — сводка, данные по дням, источники и отчёты агентов. Даты Asia/Samarkand.
- POST /api/v1/events: {id, project, type: "visit"|"customer"|"lead"|"ad_spend", source: "Google"|"Instagram"|"Telegram"|"Yandex"|"Direct"|"QR / referral"|"Other"|"Unknown", paid: boolean, amount: integer UZS, day?: YYYY-MM-DD}. Уникальный id устраняет повторный учёт. Не передавай персональные данные.
- POST /api/v1/reports: {id,project,agent,report}.
- GET/PUT /api/v1/state — настройки владельца. Запись {key,value}.
Все запросы защищены аудиторией владельца. Внешним интеграциям дополнительно нужен серверный секрет HUB_INGEST_TOKEN и доступ к приватному хостингу. Секреты только в окружении, не в source/browser. Сами внешние источники и OpenAI ещё не подключены.

## Сборка
node scripts/build-worker.mjs
Миграции в drizzle/. Браузерные ресурсы dist/index.html, dist/app.js, dist/style.css; сервер worker/handler.js.

Для независимого VPS/GitHub необходим отдельный репозиторий и серверный адаптер совместимый с API, хранилищем и авторизацией. Старый server.mjs оставлен как исходный прототип VPS; он не равнозначен полностью рабочему hosted Worker.
