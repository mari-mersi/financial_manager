-- ============================================================================
-- Миграция СУЩЕСТВУЮЩЕЙ базы finance-db:
--   1) добавляет пользователей, сессии, рабочие пространства и семейный доступ;
--   2) привязывает уже существующие данные к пространству №1 «Семейный бюджет»;
--   3) переводит бюджеты на составной ключ (workspace_id, category).
--
-- ВАЖНО: выполнить ОДИН раз ДО деплоя нового backend/worker.js.
-- Сделайте резервную копию D1 перед запуском (команды из папки backend):
--   wrangler d1 export finance-db --remote --output=../backups/d1_before_auth.sql
--   wrangler d1 execute finance-db --remote --file=../db/migration_auth.sql
--
-- Этот файл рассчитан на текущую рабочую базу, в которой уже есть таблицы
-- accounts, transactions, budgets, regulars, но ещё нет auth-таблиц.
-- ============================================================================

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT COLLATE NOCASE NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  display_name TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS users_single_admin
  ON users(is_admin) WHERE is_admin = 1;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  remembered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS workspaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'limited' CHECK (plan IN ('full', 'limited')),
  owner_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (workspace_id, user_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members(user_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO workspaces (id, name, plan, owner_user_id)
VALUES (1, 'Семейный бюджет', 'full', NULL);

-- ── Существующие данные получают workspace_id = 1 ───────────────────────────
ALTER TABLE accounts ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE transactions ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE regulars ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 1;

-- Бюджеты: category был глобальным PRIMARY KEY. В мультипользовательском
-- режиме одинаковые категории могут быть в разных пространствах, поэтому
-- ключ должен быть составным: (workspace_id, category).
DROP TABLE IF EXISTS budgets_new;

CREATE TABLE budgets_new (
  workspace_id INTEGER NOT NULL DEFAULT 1,
  category TEXT NOT NULL,
  limit_amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'RUB',
  PRIMARY KEY (workspace_id, category)
);

INSERT INTO budgets_new (workspace_id, category, limit_amount, currency)
  SELECT 1, category, limit_amount, currency FROM budgets;

DROP TABLE budgets;
ALTER TABLE budgets_new RENAME TO budgets;

CREATE INDEX IF NOT EXISTS accounts_workspace_idx ON accounts(workspace_id);
CREATE INDEX IF NOT EXISTS transactions_workspace_date_idx
  ON transactions(workspace_id, date);
CREATE INDEX IF NOT EXISTS regulars_workspace_idx ON regulars(workspace_id);
