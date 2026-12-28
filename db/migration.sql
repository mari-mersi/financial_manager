-- Историческая миграция для старых версий (до появления авторизации).
-- Для перехода на авторизацию и семейные пространства используйте
-- db/migration_auth.sql, а не этот файл.

-- Миграция для уже существующей базы finance-db.
-- Выполнить один раз до деплоя нового worker.js:
--   npx wrangler d1 execute finance-db --remote --file=migration.sql

--ALTER TABLE regulars ADD COLUMN month INTEGER;
ALTER TABLE regulars ADD COLUMN last_triggered TEXT NOT NULL DEFAULT '';