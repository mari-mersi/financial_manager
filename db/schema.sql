-- ============================================================================
-- Финансовый менеджер — полная схема для НОВОЙ, пустой базы D1.
-- Для уже существующей базы (accounts/transactions/budgets/regulars уже есть)
-- используйте db/migration_auth.sql, а не этот файл.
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

-- В системе может быть только один администратор.
CREATE UNIQUE INDEX IF NOT EXISTS users_single_admin
  ON users(is_admin) WHERE is_admin = 1;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                 -- SHA-256 от секретного токена, не сам токен
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,         -- Unix-время в миллисекундах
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

-- Ограничитель попыток входа/регистрации.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

-- Рабочее пространство для существующих данных. После первого входа
-- владельца (администратора) сюда будет записан owner_user_id.
INSERT OR IGNORE INTO workspaces (id, name, plan, owner_user_id)
VALUES (1, 'Семейный бюджет', 'full', NULL);

-- ============================================================================
-- Финансовые данные. workspace_id отделяет данные разных пользователей.
-- ============================================================================

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL,
  balance REAL NOT NULL DEFAULT 0,
  note TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS accounts_workspace_idx ON accounts(workspace_id);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL DEFAULT 1,
  account_id TEXT NOT NULL,
  to_account_id TEXT,
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  to_amount REAL,
  category TEXT,
  date TEXT NOT NULL,
  currency TEXT NOT NULL,
  to_currency TEXT,
  comment TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS transactions_workspace_date_idx
  ON transactions(workspace_id, date);

CREATE TABLE IF NOT EXISTS budgets (
  workspace_id INTEGER NOT NULL DEFAULT 1,
  category TEXT NOT NULL,
  limit_amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'RUB',
  PRIMARY KEY (workspace_id, category)
);

CREATE TABLE IF NOT EXISTS regulars (
  id TEXT PRIMARY KEY,
  workspace_id INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  account_id TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  period TEXT NOT NULL,
  day INTEGER,
  interval_days INTEGER,
  month INTEGER,
  last_triggered TEXT NOT NULL DEFAULT '',
  category TEXT
);

CREATE INDEX IF NOT EXISTS regulars_workspace_idx ON regulars(workspace_id);
