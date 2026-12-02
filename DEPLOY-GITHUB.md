# Запуск через GitHub и Vercel без Docker

Docker на вашем компьютере не требуется. GitHub хранит исходный код и запускает проверки; Next.js API работает на Vercel, а постоянные данные — во внешней PostgreSQL. GitHub Pages не выполняет этот серверный API.

## Перенос исходников

Распакуйте SkillMap-ai-development.zip. Создайте приватный GitHub-репозиторий и загрузите содержимое папки skillmap-ai в его корень, включая .github, package-lock.json и db. Не загружайте .env.local, data, .next, node_modules, журналы и ключи. Они исключены из архива и .gitignore. Репозиторий в этой работе не создан и не опубликован.

## Локальная разработка

Установите Node.js 24 LTS. В папке проекта выполните npm ci. Скопируйте .env.example в .env.local, задайте свой AI_API_KEY и точный AI_MODEL из GET /models провайдера. Для codex.sale оставьте AI_PROVIDER=api, AI_PROTOCOL=responses и AI_BASE_URL=https://codex.sale/v1. Не добавляйте ключ в NEXT_PUBLIC_*.

Для локальной SQLite оставьте DATABASE_URL пустым, задайте COOKIE_SECURE=false, RUN_MIGRATIONS=true, AUTO_SEED=true. Затем выполните npm run db:migrate, при необходимости npm run db:seed, npm run dev -- --port 3001. Для явного офлайн-режима задайте AI_PROVIDER=demo; такой режим не является живой генерацией через провайдера.

## Постоянная база

Создайте внешнюю PostgreSQL-базу с защищённым подключением и получите DATABASE_URL в панели её владельца. Подходит стандартный PostgreSQL, в том числе управляемые сервисы Neon или Supabase. Для serverless используйте рекомендованный поставщиком pooled URL; параметры TLS сохраните из его строки подключения. Не отключайте проверку сертификатов. Preview и Production должны использовать разные базы.

На доверенном ПК задайте DATABASE_URL в .env.local и выполните npm run db:migrate. Скрипт выполняет миграции с блокировкой PostgreSQL и не печатает строку подключения. Не выполняйте миграции над чужой или общей базой. Для начальных авторских курсов отдельно выполните npm run db:seed. Старая локальная SQLite автоматически во внешнюю базу не переносится: это отдельная операция после выбора базы и резервного копирования.

## Импорт в Vercel

В Vercel выберите Add New → Project → ваш GitHub-репозиторий. Framework Preset: Next.js, Root Directory: папка с package.json (если содержимое архива загружено без выравнивания — skillmap-ai). Node.js: 24.x. Install: npm ci; Build: npm run build; Output Directory: настройка Next.js по умолчанию.

Задайте серверные Environment Variables для Production и отдельно для Preview: DATABASE_URL, AI_API_KEY, AI_BASE_URL, AI_MODEL, AI_PROTOCOL=responses, AI_PROVIDER=api, AI_ALLOW_DEMO_FALLBACK=false, DIDAPT_V2_ENABLED=true, CURRICULUM_V3_ENABLED=true, ALLOW_DEMO_AUTH=false, ALLOW_DEMO_TOOLS=false, COOKIE_SECURE=true, RUN_MIGRATIONS=false, AUTO_SEED=false. APP_ORIGIN — точный HTTPS origin вашего сайта, без завершающего слеша. Не задавайте origin Production для другого Preview-домена.

Включите Fluid compute. Обработчик API ограничен 240 секундами, отдельный большой запрос ИИ — 180 секундами. Завершённые этапы записываются в БД; при прерывании lease истекает и этап можно продолжить. Модельный ответ всё ещё может не уложиться: программа не подменяется фиктивной. Нельзя обещать время генерации независимо от провайдера.

Для исследователя сначала откройте рабочее пространство и получите UUID своего профиля через /api/me. Только владелец проекта назначает этот UUID в RESEARCHER_USER_IDS в настройках Vercel. Перезапустите deployment после изменения переменных. Участники подключаются через /experiment; управление — /research. Приватный учебный профиль переносится через одноразовый код в настройках, когда оба устройства используют один сервер и одну постоянную базу.

Перед открытием пользователям выполните npm run deployment:check с production-переменными на доверенном ПК. Проверка не раскрывает секретов. Она проверяет наличие конфигурации, а не публикацию и не правовые условия провайдера. Проверьте /api/health, сохранение прогресса после повторного входа, миграцию 10 и сохранность компонентов после нового deployment. Реального размещения в этой работе не выполнялось.

## Генерации и эксплуатация

Курс проходит девять сохраняемых этапов. Domain Expert сохраняет небольшие исправления карты, а не повторяет её целиком. Материалы создаются по урокам. Очередь generation_jobs хранится в PostgreSQL, владелец видит продолжение на главной или /create?job=UUID. Работа продолжается запросами открытой страницы; при закрытом браузере задача ждёт следующего открытия. Постоянного фонового worker, Cron и бесконечного WebSocket нет. Для автоматической обработки без открытой страницы потребуется отдельно подключить защищённый worker/Workflow; текущая версия этого не обещает.

Ограничения AI_ACCOUNT_DAILY_TOKENS, AI_USER_DAILY_TOKENS, AI_COURSE_DAILY_TOKENS, AI_DAILY_REQUESTS и AI_MAX_CONCURRENT сохраняются в БД. Неизвестный расход после ошибки учитывается консервативным резервом, а не выдаётся за фактические токены. Система не рассчитывает стоимость в рублях без тарифа провайдера. Для внешнего сервиса дополнительно настройте его собственный лимит расходов.

GitHub Actions проверяет типы, линтер, production build и тесты. SQL дополнительно проверяется встроенным PostgreSQL-движком PGlite без Docker. Отдельная задача workflow использует PostgreSQL на инфраструктуре GitHub; локально устанавливать Docker для неё не нужно. Сам workflow пока не выполнялся в вашем аккаунте.

Официальные инструкции: https://vercel.com/docs/git/vercel-for-github ; https://vercel.com/docs/environment-variables ; https://vercel.com/docs/functions/limitations . Лимиты тарифа проверьте перед размещением; на 02.12.2026 Fluid Node.js Hobby допускает до 300 секунд.
