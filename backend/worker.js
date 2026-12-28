// worker.js — API финансового менеджера
// Cloudflare Worker + D1: аккаунты, сессии, семейные пространства и финансовые данные.

const DEFAULT_ALLOWED_ORIGINS = [
  'https://mari-mersi.github.io',
  'https://www.mari-mersi.github.io',
];

const LIMITED_RECORD_LIMIT = 50;
const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней
const SESSION_TTL_SHORT_MS = 12 * 60 * 60 * 1000;         // 12 часов
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const REGISTER_MAX_PER_DAY = 20;
const REGISTER_WINDOW_MS = 24 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const assert = (condition, message) => {
  if (!condition) throw new HttpError(message);
};

const text = value => (value == null ? '' : String(value));
const hasText = value => text(value).trim().length > 0;
const normalizeEmail = value => text(value).trim().toLowerCase();
const nowMs = () => Date.now();

const ACCOUNT_TYPES = new Set(['cash', 'card', 'credit', 'deposit']);
const CURRENCIES = new Set(['RUB', 'USD', 'VND']);
const TRANSACTION_TYPES = new Set(['expense', 'income', 'transfer']);
const PERIODS = new Set(['daily', 'weekly', 'monthly', 'yearly', 'custom']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const accountView = r => ({
  id: r.id,
  name: r.name,
  type: r.type,
  currency: r.currency,
  balance: r.balance,
  note: r.note || '',
});

const txView = r => ({
  id: r.id,
  accountId: r.account_id,
  toAccountId: r.to_account_id ?? null,
  type: r.type,
  amount: r.amount,
  toAmount: r.to_amount ?? null,
  category: r.category ?? '',
  date: r.date,
  currency: r.currency,
  toCurrency: r.to_currency ?? null,
  comment: r.comment ?? '',
});

const budgetView = r => ({
  category: r.category,
  limit: r.limit_amount,
  currency: r.currency,
});

const regularView = r => ({
  id: r.id,
  title: r.title,
  type: r.type,
  accountId: r.account_id,
  amount: r.amount,
  currency: r.currency,
  period: r.period,
  day: r.day,
  intervalDays: r.interval_days,
  month: r.month ?? null,
  lastTriggered: r.last_triggered ?? '',
  category: r.category ?? '',
});

function parseAccount(b) {
  assert(b && typeof b === 'object', 'Некорректное тело запроса');
  assert(hasText(b.name), 'Поле name обязательно');
  assert(ACCOUNT_TYPES.has(b.type), 'Неверный тип счёта');
  assert(CURRENCIES.has(b.currency), 'Неверная валюта счёта');
  assert(Number.isFinite(b.balance), 'Поле balance должно быть числом');

  return {
    name: text(b.name).trim(),
    type: b.type,
    currency: b.currency,
    balance: b.balance,
    note: text(b.note),
  };
}

function parseTransaction(b) {
  assert(b && typeof b === 'object', 'Некорректное тело запроса');
  assert(hasText(b.accountId), 'Поле accountId обязательно');
  assert(TRANSACTION_TYPES.has(b.type), 'Неверный тип операции');
  assert(Number.isFinite(b.amount) && b.amount > 0, 'Сумма операции должна быть больше 0');
  assert(hasText(b.date) && DATE_RE.test(text(b.date)), 'Некорректная дата операции');
  assert(CURRENCIES.has(b.currency), 'Неверная валюта операции');

  const isTransfer = b.type === 'transfer';
  if (isTransfer) {
    assert(hasText(b.toAccountId), 'Поле toAccountId обязательно для перевода');
    assert(Number.isFinite(b.toAmount) && b.toAmount > 0, 'Сумма зачисления должна быть больше 0');
    assert(CURRENCIES.has(b.toCurrency), 'Неверная валюта зачисления');
  }

  return {
    accountId: text(b.accountId),
    toAccountId: isTransfer ? text(b.toAccountId) : null,
    type: b.type,
    amount: b.amount,
    toAmount: isTransfer ? b.toAmount : null,
    category: text(b.category) || (isTransfer ? 'Перевод' : ''),
    date: text(b.date),
    currency: b.currency,
    toCurrency: isTransfer ? b.toCurrency : null,
    comment: text(b.comment),
  };
}

function parseTransactionPatch(b) {
  assert(b && typeof b === 'object', 'Некорректное тело запроса');
  assert(Number.isFinite(b.amount) && b.amount > 0, 'Сумма операции должна быть больше 0');
  assert(hasText(b.date) && DATE_RE.test(text(b.date)), 'Некорректная дата операции');

  return {
    amount: b.amount,
    category: text(b.category),
    date: text(b.date),
    comment: text(b.comment),
  };
}

function parseBudget(b) {
  assert(b && typeof b === 'object', 'Некорректное тело запроса');
  assert(hasText(b.category), 'Поле category обязательно');
  assert(Number.isFinite(b.limit) && b.limit > 0, 'Лимит должен быть больше 0');
  assert(CURRENCIES.has(b.currency), 'Неверная валюта бюджета');

  return {
    category: text(b.category).trim(),
    limit: b.limit,
    currency: b.currency,
  };
}

function parseRegular(b) {
  assert(b && typeof b === 'object', 'Некорректное тело запроса');
  assert(hasText(b.title), 'Поле title обязательно');
  assert(b.type === 'expense' || b.type === 'income', 'Неверный тип автоплатежа');
  assert(hasText(b.accountId), 'Поле accountId обязательно');
  assert(Number.isFinite(b.amount) && b.amount > 0, 'Сумма автоплатежа должна быть больше 0');
  assert(CURRENCIES.has(b.currency), 'Неверная валюта автоплатежа');
  assert(PERIODS.has(b.period), 'Неверный период автоплатежа');

  let day = null;
  if (b.period === 'monthly' || b.period === 'yearly') {
    assert(
      Number.isInteger(b.day) && b.day >= 1 && b.day <= 31,
      'День автоплатежа должен быть от 1 до 31'
    );
    day = b.day;
  }

  let intervalDays = null;
  if (b.period === 'custom') {
    assert(
      Number.isInteger(b.intervalDays) && b.intervalDays >= 1,
      'Интервал должен быть не меньше 1 дня'
    );
    intervalDays = b.intervalDays;
  }

  let month = null;
  if (b.period === 'yearly' && b.month != null) {
    assert(
      Number.isInteger(b.month) && b.month >= 0 && b.month <= 11,
      'Месяц автоплатежа должен быть от 0 до 11'
    );
    month = b.month;
  }

  return {
    title: text(b.title).trim(),
    type: b.type,
    accountId: text(b.accountId),
    amount: b.amount,
    currency: b.currency,
    period: b.period,
    day,
    intervalDays,
    month,
    lastTriggered: text(b.lastTriggered),
    category: text(b.category),
  };
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError('Некорректный JSON в теле запроса', 400);
  }
}

/* ─────────────────────────── CORS ─────────────────────────── */

function isOriginAllowed(origin, env) {
  if (!origin) return true;
  if (origin === 'null') return env.ALLOW_LOCAL_FILE !== 'false';
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;

  const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);
  if (env.ALLOWED_ORIGINS) {
    for (const item of String(env.ALLOWED_ORIGINS).split(',')) {
      const value = item.trim();
      if (value) allowed.add(value);
    }
  }
  return allowed.has(origin);
}

function getCorsHeaders(origin, env) {
  if (!origin) return {};
  if (!isOriginAllowed(origin, env)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Workspace-Id',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(data, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...corsHeaders },
  });
}

/* ─────────────────────────── Криптография ─────────────────────────── */

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlEncode(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function derivePassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await derivePassword(password, salt, PBKDF2_ITERATIONS);
  const saltBase64 = bytesToBase64(salt);
  const hashBase64 = bytesToBase64(hash);
  return {
    passwordHash: `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${saltBase64}$${hashBase64}`,
    salt: saltBase64,
  };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function verifyPassword(password, user) {
  try {
    const encoded = text(user.password_hash);
    const parts = encoded.split('$');
    let iterations = PBKDF2_ITERATIONS;
    let saltBase64;
    let expectedBase64;

    if (parts.length === 4 && parts[0] === 'pbkdf2_sha256') {
      iterations = Number(parts[1]);
      saltBase64 = parts[2];
      expectedBase64 = parts[3];
    } else if (user.salt && encoded) {
      saltBase64 = user.salt;
      expectedBase64 = encoded;
    } else {
      return false;
    }

    if (!Number.isInteger(iterations) || iterations < 1 || !saltBase64 || !expectedBase64) {
      return false;
    }

    const salt = base64ToBytes(saltBase64);
    const expected = base64ToBytes(expectedBase64);
    const actual = await derivePassword(password, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch (e) {
    console.error('Ошибка проверки пароля', e);
    return false;
  }
}

/* ─────────────────────────── Пароли, email, сессии ─────────────────────────── */

function validateEmail(email) {
  assert(email.length >= 5 && email.length <= 254, 'Укажите корректный email');
  assert(EMAIL_RE.test(email), 'Укажите корректный email');
}

function validatePassword(password) {
  assert(typeof password === 'string', 'Пароль обязателен');
  assert(password.length >= 8, 'Пароль должен быть не короче 8 символов');
  assert(password.length <= 200, 'Пароль слишком длинный');
}

function bearerToken(request) {
  const value = request.headers.get('Authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function authenticate(request, env) {
  const token = bearerToken(request);
  if (!token || token.length > 512) return null;

  const sessionHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.is_admin
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ?`
  ).bind(sessionHash, nowMs()).first();

  if (!row) return null;
  return {
    sessionHash,
    expiresAt: row.expires_at,
    user: {
      id: row.id,
      email: row.email,
      isAdmin: !!row.is_admin,
    },
  };
}

async function requireAuth(request, env) {
  const auth = await authenticate(request, env);
  if (!auth) throw new HttpError('Требуется вход в аккаунт', 401);
  return auth;
}

async function createSession(env, userId, remembered) {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = nowMs() + (remembered ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS);

  await env.DB.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, remembered) VALUES (?, ?, ?, ?)'
  ).bind(tokenHash, userId, expiresAt, remembered ? 1 : 0).run();

  return { token, expiresAt, remembered: !!remembered };
}

async function deleteSession(env, token) {
  if (!token) return;
  const hash = await sha256Hex(token);
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(hash).run();
}

async function loadWorkspaces(env, userId) {
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.name, w.plan, wm.role,
            (SELECT COUNT(*) FROM accounts a WHERE a.workspace_id = w.id)
            + (SELECT COUNT(*) FROM transactions t WHERE t.workspace_id = w.id)
            + (SELECT COUNT(*) FROM budgets b WHERE b.workspace_id = w.id)
            + (SELECT COUNT(*) FROM regulars r WHERE r.workspace_id = w.id) AS record_count
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
      WHERE wm.user_id = ?
      ORDER BY CASE w.plan WHEN 'full' THEN 0 ELSE 1 END, wm.created_at ASC, w.id ASC`
  ).bind(userId).all();

  return results.map(row => ({
    id: row.id,
    name: row.name,
    plan: row.plan,
    role: row.role,
    recordCount: Number(row.record_count) || 0,
    recordLimit: row.plan === 'limited' ? LIMITED_RECORD_LIMIT : null,
  }));
}

async function buildAuthPayload(env, userId) {
  const user = await env.DB.prepare(
    'SELECT id, email, is_admin FROM users WHERE id = ?'
  ).bind(userId).first();
  if (!user) throw new HttpError('Пользователь не найден', 404);

  return {
    user: {
      id: user.id,
      email: user.email,
      isAdmin: !!user.is_admin,
    },
    workspaces: await loadWorkspaces(env, userId),
  };
}

/* ─────────────────────────── Ограничитель запросов ─────────────────────────── */

function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

async function checkRateLimit(env, key, limit) {
  const row = await env.DB.prepare(
    'SELECT count, reset_at FROM rate_limits WHERE key = ?'
  ).bind(key).first();
  if (row && Number(row.reset_at) > nowMs() && Number(row.count) >= limit) {
    throw new HttpError('Слишком много попыток. Попробуйте позже.', 429);
  }
}

async function incrementRateLimit(env, key, windowMs) {
  const now = nowMs();
  const resetAt = now + windowMs;
  await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END`
  ).bind(key, resetAt, now, now, resetAt).run();
}

async function clearRateLimit(env, key) {
  await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

/* ─────────────────────────── Рабочие пространства ─────────────────────────── */

function parseWorkspaceId(value) {
  assert(/^\d+$/.test(value), 'Некорректный id пространства');
  return Number(value);
}

async function resolveWorkspace(request, env, user) {
  const header = request.headers.get('X-Workspace-Id');
  let workspaceId = null;

  if (header != null && header.trim() !== '') {
    workspaceId = parseWorkspaceId(header.trim());
  }

  let row;
  if (workspaceId != null) {
    row = await env.DB.prepare(
      `SELECT w.id, w.name, w.plan, w.owner_user_id, wm.role
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id
        WHERE w.id = ? AND wm.user_id = ?`
    ).bind(workspaceId, user.id).first();
    if (!row) throw new HttpError('Нет доступа к этому пространству', 403);
  } else {
    row = await env.DB.prepare(
      `SELECT w.id, w.name, w.plan, w.owner_user_id, wm.role
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id
        WHERE wm.user_id = ?
        ORDER BY wm.created_at ASC, w.id ASC
        LIMIT 1`
    ).bind(user.id).first();
    if (!row) throw new HttpError('У пользователя нет рабочего пространства', 403);
  }

  return row;
}

async function requireWorkspaceAdmin(env, user, workspaceId) {
  if (!user.isAdmin) throw new HttpError('Недостаточно прав', 403);
  const workspace = await env.DB.prepare(
    'SELECT id, name, plan, owner_user_id FROM workspaces WHERE id = ?'
  ).bind(workspaceId).first();

  if (!workspace) throw new HttpError('Пространство не найдено', 404);
  if (Number(workspace.owner_user_id) !== Number(user.id)) {
    throw new HttpError('Управлять семейным доступом может только владелец пространства', 403);
  }
  return workspace;
}

async function countWorkspaceRecords(env, workspaceId) {
  const row = await env.DB.prepare(
    `SELECT
      (SELECT COUNT(*) FROM accounts WHERE workspace_id = ?)
      + (SELECT COUNT(*) FROM transactions WHERE workspace_id = ?)
      + (SELECT COUNT(*) FROM budgets WHERE workspace_id = ?)
      + (SELECT COUNT(*) FROM regulars WHERE workspace_id = ?) AS total`
  ).bind(workspaceId, workspaceId, workspaceId, workspaceId).first();
  return Number(row?.total) || 0;
}

async function ensureCanCreateRecord(env, workspace) {
  if (workspace.plan !== 'limited') return;
  const total = await countWorkspaceRecords(env, workspace.id);
  if (total >= LIMITED_RECORD_LIMIT) {
    throw new HttpError(
      `Лимит демо-доступа: можно создать не более ${LIMITED_RECORD_LIMIT} записей. ` +
      'Удалите запись или попросите администратора выдать полный доступ к семейному пространству.',
      403
    );
  }
}

async function assertAccountInWorkspace(env, workspaceId, accountId) {
  const account = await env.DB.prepare(
    'SELECT id FROM accounts WHERE id = ? AND workspace_id = ?'
  ).bind(accountId, workspaceId).first();
  if (!account) throw new HttpError('Счёт не найден в этом пространстве', 404);
}

async function createPersonalWorkspace(env, userId) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO workspaces (name, plan, owner_user_id) VALUES ('Личный бюджет', 'limited', ?)"
    ).bind(userId),
    env.DB.prepare(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       SELECT w.id, ?, 'owner'
         FROM workspaces w
        WHERE w.owner_user_id = ? AND w.plan = 'limited'
        ORDER BY w.id DESC
        LIMIT 1`
    ).bind(userId, userId),
  ]);
}

async function claimAdminWorkspace(env, userId) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO workspaces (id, name, plan, owner_user_id) VALUES (1, 'Семейный бюджет', 'full', NULL)"
    ),
    env.DB.prepare('UPDATE workspaces SET owner_user_id = ? WHERE id = 1').bind(userId),
    env.DB.prepare(
      "INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role) VALUES (1, ?, 'owner')"
    ).bind(userId),
  ]);
}

/* ─────────────────────────── Обработчики авторизации ─────────────────────────── */

async function handleRegister(request, env, json) {
  if (env.REGISTRATION_ENABLED === 'false') {
    throw new HttpError('Регистрация новых пользователей временно отключена', 403);
  }

  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  validateEmail(email);
  validatePassword(body.password);
  const remembered = body.remember === true;
  const ip = clientIp(request);
  const regKey = `register:${ip}`;
  await checkRateLimit(env, regKey, REGISTER_MAX_PER_DAY);

  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) throw new HttpError('Пользователь с таким email уже зарегистрирован', 409);

  const adminEmail = normalizeEmail(env.ADMIN_EMAIL);
  const adminSetupCode = text(env.ADMIN_SETUP_CODE).trim();
  const existingAdmin = await env.DB.prepare(
    'SELECT id FROM users WHERE is_admin = 1 LIMIT 1'
  ).first();

  // Не даём случайному посетителю забрать существующие данные:
  // администратором может стать только email из ADMIN_EMAIL, а при заданном
  // ADMIN_SETUP_CODE — ещё и только с одноразовым кодом настройки.
  const wantsAdmin = !existingAdmin && !!adminEmail && adminEmail === email;
  const setupCodeOk = !adminSetupCode || text(body.setupCode).trim() === adminSetupCode;
  if (wantsAdmin && !setupCodeOk) {
    throw new HttpError('Неверный код настройки администратора', 403);
  }
  const tryAdmin = wantsAdmin && setupCodeOk;

  const { passwordHash, salt } = await hashPassword(body.password);
  const displayName = email.split('@')[0];

  let userId = null;
  let provisioned = false;
  try {
    const insert = await env.DB.prepare(
      `INSERT INTO users (email, password_hash, salt, display_name, is_admin)
       VALUES (?, ?, ?, ?, 0)`
    ).bind(email, passwordHash, salt, displayName).run();
    userId = insert.meta?.last_row_id;

    if (!userId) {
      const row = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      userId = row?.id;
    }
    if (!userId) throw new Error('Не удалось получить id нового пользователя');

    let isAdmin = false;
    if (tryAdmin) {
      await env.DB.prepare(
        `UPDATE users SET is_admin = 1
          WHERE id = ?
            AND NOT EXISTS (SELECT 1 FROM users WHERE is_admin = 1 AND id <> ?)`
      ).bind(userId, userId).run();

      const updated = await env.DB.prepare('SELECT is_admin FROM users WHERE id = ?')
        .bind(userId).first();
      isAdmin = !!updated?.is_admin;
    }

    if (isAdmin) {
      await claimAdminWorkspace(env, userId);
    } else {
      await createPersonalWorkspace(env, userId);
    }
    provisioned = true;
  } catch (e) {
    if (userId && !provisioned) {
      try {
        await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
      } catch (cleanupError) {
        console.error('Не удалось откатить нового пользователя', cleanupError);
      }
    }
    throw e;
  }

  await incrementRateLimit(env, regKey, REGISTER_WINDOW_MS);
  const session = await createSession(env, userId, remembered);
  const payload = await buildAuthPayload(env, userId);
  return json({ ...session, ...payload }, 201);
}

async function handleLogin(request, env, json) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  validateEmail(email);
  assert(typeof body.password === 'string' && body.password.length > 0, 'Введите пароль');
  assert(body.password.length <= 200, 'Пароль слишком длинный');
  const remembered = body.remember === true;

  const ip = clientIp(request);
  const loginKey = `login:${email}:${ip}`;
  await checkRateLimit(env, loginKey, LOGIN_MAX_FAILURES);

  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  const passwordOk = user ? await verifyPassword(body.password, user) : false;

  if (!user || !passwordOk) {
    await incrementRateLimit(env, loginKey, LOGIN_WINDOW_MS);
    throw new HttpError('Неверный email или пароль', 401);
  }

  await clearRateLimit(env, loginKey);
  const session = await createSession(env, user.id, remembered);
  const payload = await buildAuthPayload(env, user.id);
  return json({ ...session, ...payload });
}

/* ─────────────────────────── Маршрутизация ─────────────────────────── */

async function handleRequest(request, env, url, corsHeaders) {
  const path = url.pathname;
  const method = request.method;
  const json = (data, status = 200) => jsonResponse(data, status, corsHeaders);

  try {
    if (path === '/api/health' && method === 'GET') {
      return json({ ok: true });
    }

    if (path === '/api/auth/register' && method === 'POST') {
      return await handleRegister(request, env, json);
    }

    if (path === '/api/auth/login' && method === 'POST') {
      return await handleLogin(request, env, json);
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      await deleteSession(env, bearerToken(request));
      return json({ ok: true });
    }

    const auth = await requireAuth(request, env);

    if (path === '/api/auth/me' && method === 'GET') {
      return json(await buildAuthPayload(env, auth.user.id));
    }

    // ── Семейный доступ (только администратор/владелец пространства) ─────────
    const workspaceMembersMatch = path.match(/^\/api\/workspaces\/(\d+)\/members$/);
    if (workspaceMembersMatch) {
      const workspaceId = Number(workspaceMembersMatch[1]);
      const workspace = await requireWorkspaceAdmin(env, auth.user, workspaceId);

      if (method === 'GET') {
        const { results } = await env.DB.prepare(
          `SELECT u.id, u.email, wm.role, wm.created_at
             FROM workspace_members wm
             JOIN users u ON u.id = wm.user_id
            WHERE wm.workspace_id = ?
            ORDER BY CASE wm.role WHEN 'owner' THEN 0 ELSE 1 END, u.email`
        ).bind(workspaceId).all();

        return json({
          workspaceId,
          workspaceName: workspace.name,
          plan: workspace.plan,
          recordCount: await countWorkspaceRecords(env, workspaceId),
          recordLimit: workspace.plan === 'limited' ? LIMITED_RECORD_LIMIT : null,
          members: results.map(row => ({
            id: row.id,
            email: row.email,
            role: row.role,
            createdAt: row.created_at,
          })),
        });
      }

      if (method === 'POST') {
        const body = await readJson(request);
        const email = normalizeEmail(body.email);
        validateEmail(email);

        const target = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?')
          .bind(email).first();
        if (!target) {
          throw new HttpError(
            'Пользователь с таким email не найден. Попросите его сначала зарегистрироваться на сайте.',
            404
          );
        }

        const existing = await env.DB.prepare(
          'SELECT user_id FROM workspace_members WHERE workspace_id = ? AND user_id = ?'
        ).bind(workspaceId, target.id).first();
        if (existing) throw new HttpError('У этого пользователя уже есть доступ к пространству', 409);

        await env.DB.prepare(
          "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'member')"
        ).bind(workspaceId, target.id).run();

        return json({
          ok: true,
          member: { id: target.id, email: target.email, role: 'member' },
        }, 201);
      }

      return json({ error: 'Not found' }, 404);
    }

    const workspaceMemberDeleteMatch = path.match(/^\/api\/workspaces\/(\d+)\/members\/(\d+)$/);
    if (workspaceMemberDeleteMatch) {
      const workspaceId = Number(workspaceMemberDeleteMatch[1]);
      const targetUserId = Number(workspaceMemberDeleteMatch[2]);
      const workspace = await requireWorkspaceAdmin(env, auth.user, workspaceId);

      if (method !== 'DELETE') return json({ error: 'Not found' }, 404);
      if (Number(workspace.owner_user_id) === targetUserId) {
        throw new HttpError('Нельзя забрать доступ у владельца пространства', 403);
      }

      const membership = await env.DB.prepare(
        'SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?'
      ).bind(workspaceId, targetUserId).first();
      if (!membership) throw new HttpError('Пользователь не имеет доступа к пространству', 404);
      if (membership.role === 'owner') throw new HttpError('Нельзя забрать доступ у владельца пространства', 403);

      await env.DB.prepare(
        'DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?'
      ).bind(workspaceId, targetUserId).run();

      return json({ ok: true });
    }

    // ── Данные активного рабочего пространства ───────────────────────────────
    const workspace = await resolveWorkspace(request, env, auth.user);
    const workspaceId = workspace.id;

    // Счета
    if (path === '/api/accounts' && method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM accounts WHERE workspace_id = ?'
      ).bind(workspaceId).all();
      return json(results.map(accountView));
    }

    if (path === '/api/accounts' && method === 'POST') {
      const b = parseAccount(await readJson(request));
      await ensureCanCreateRecord(env, workspace);
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO accounts (id, workspace_id, name, type, currency, balance, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, workspaceId, b.name, b.type, b.currency, b.balance, b.note).run();
      return json({ id });
    }

    if (path.startsWith('/api/accounts/') && method === 'PUT') {
      const id = path.split('/')[3];
      const b = parseAccount(await readJson(request));
      const result = await env.DB.prepare(
        'UPDATE accounts SET name=?, type=?, currency=?, balance=?, note=? WHERE id=? AND workspace_id=?'
      ).bind(b.name, b.type, b.currency, b.balance, b.note, id, workspaceId).run();
      if (!result.meta?.changes) throw new HttpError('Счёт не найден', 404);
      return json({ ok: true });
    }

    if (path.startsWith('/api/accounts/') && method === 'DELETE') {
      const id = path.split('/')[3];
      const account = await env.DB.prepare(
        'SELECT id FROM accounts WHERE id = ? AND workspace_id = ?'
      ).bind(id, workspaceId).first();
      if (!account) throw new HttpError('Счёт не найден', 404);

      await env.DB.batch([
        env.DB.prepare(
          'DELETE FROM transactions WHERE workspace_id = ? AND (account_id = ? OR to_account_id = ?)'
        ).bind(workspaceId, id, id),
        env.DB.prepare(
          'DELETE FROM regulars WHERE workspace_id = ? AND account_id = ?'
        ).bind(workspaceId, id),
        env.DB.prepare(
          'DELETE FROM accounts WHERE id = ? AND workspace_id = ?'
        ).bind(id, workspaceId),
      ]);
      return json({ ok: true });
    }

    // Транзакции
    if (path === '/api/transactions' && method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM transactions WHERE workspace_id = ? ORDER BY date DESC'
      ).bind(workspaceId).all();
      return json(results.map(txView));
    }

    if (path === '/api/transactions' && method === 'POST') {
      const b = parseTransaction(await readJson(request));
      await assertAccountInWorkspace(env, workspaceId, b.accountId);
      if (b.type === 'transfer') {
        await assertAccountInWorkspace(env, workspaceId, b.toAccountId);
      }
      await ensureCanCreateRecord(env, workspace);

      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO transactions
          (id, workspace_id, account_id, to_account_id, type, amount, to_amount, category, date, currency, to_currency, comment)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        id, workspaceId, b.accountId, b.toAccountId, b.type, b.amount, b.toAmount,
        b.category, b.date, b.currency, b.toCurrency, b.comment
      ).run();
      return json({ id });
    }

    if (path.startsWith('/api/transactions/') && method === 'PUT') {
      const id = path.split('/')[3];
      const b = parseTransactionPatch(await readJson(request));
      const result = await env.DB.prepare(
        `UPDATE transactions
            SET amount=?, category=?, date=?, comment=?
          WHERE id=? AND workspace_id=?`
      ).bind(b.amount, b.category, b.date, b.comment, id, workspaceId).run();
      if (!result.meta?.changes) throw new HttpError('Операция не найдена', 404);
      return json({ ok: true });
    }

    if (path.startsWith('/api/transactions/') && method === 'DELETE') {
      const id = path.split('/')[3];
      const result = await env.DB.prepare(
        'DELETE FROM transactions WHERE id=? AND workspace_id=?'
      ).bind(id, workspaceId).run();
      if (!result.meta?.changes) throw new HttpError('Операция не найдена', 404);
      return json({ ok: true });
    }

    // Бюджеты
    if (path === '/api/budgets' && method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM budgets WHERE workspace_id = ? ORDER BY category'
      ).bind(workspaceId).all();
      return json(results.map(budgetView));
    }

    if (path === '/api/budgets' && method === 'POST') {
      const b = parseBudget(await readJson(request));
      const existing = await env.DB.prepare(
        'SELECT category FROM budgets WHERE workspace_id = ? AND category = ?'
      ).bind(workspaceId, b.category).first();
      if (existing) throw new HttpError('Бюджет для этой категории уже существует', 409);
      await ensureCanCreateRecord(env, workspace);

      await env.DB.prepare(
        'INSERT INTO budgets (workspace_id, category, limit_amount, currency) VALUES (?, ?, ?, ?)'
      ).bind(workspaceId, b.category, b.limit, b.currency).run();
      return json({ ok: true });
    }

    if (path.startsWith('/api/budgets/') && method === 'PUT') {
      const oldCategory = decodeURIComponent(path.split('/')[3]);
      const b = parseBudget(await readJson(request));
      const old = await env.DB.prepare(
        'SELECT category FROM budgets WHERE workspace_id = ? AND category = ?'
      ).bind(workspaceId, oldCategory).first();
      if (!old) throw new HttpError('Бюджет не найден', 404);

      if (b.category !== oldCategory) {
        const existing = await env.DB.prepare(
          'SELECT category FROM budgets WHERE workspace_id = ? AND category = ?'
        ).bind(workspaceId, b.category).first();
        if (existing) throw new HttpError('Бюджет с такой категорией уже существует', 409);
      }

      await env.DB.prepare(
        'UPDATE budgets SET category=?, limit_amount=?, currency=? WHERE workspace_id=? AND category=?'
      ).bind(b.category, b.limit, b.currency, workspaceId, oldCategory).run();
      return json({ ok: true });
    }

    if (path.startsWith('/api/budgets/') && method === 'DELETE') {
      const category = decodeURIComponent(path.split('/')[3]);
      const result = await env.DB.prepare(
        'DELETE FROM budgets WHERE workspace_id = ? AND category = ?'
      ).bind(workspaceId, category).run();
      if (!result.meta?.changes) throw new HttpError('Бюджет не найден', 404);
      return json({ ok: true });
    }

    // Автоплатежи
    if (path === '/api/regulars' && method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM regulars WHERE workspace_id = ?'
      ).bind(workspaceId).all();
      return json(results.map(regularView));
    }

    if (path === '/api/regulars' && method === 'POST') {
      const b = parseRegular(await readJson(request));
      await assertAccountInWorkspace(env, workspaceId, b.accountId);
      await ensureCanCreateRecord(env, workspace);

      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO regulars
          (id, workspace_id, title, type, account_id, amount, currency, period, day, interval_days, month, last_triggered, category)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        id, workspaceId, b.title, b.type, b.accountId, b.amount, b.currency, b.period,
        b.day, b.intervalDays, b.month, b.lastTriggered, b.category
      ).run();
      return json({ id });
    }

    if (path.startsWith('/api/regulars/') && method === 'PUT') {
      const id = path.split('/')[3];
      const b = parseRegular(await readJson(request));
      await assertAccountInWorkspace(env, workspaceId, b.accountId);

      const result = await env.DB.prepare(
        `UPDATE regulars
            SET title=?, type=?, account_id=?, amount=?, currency=?, period=?,
                day=?, interval_days=?, month=?, last_triggered=?, category=?
          WHERE id=? AND workspace_id=?`
      ).bind(
        b.title, b.type, b.accountId, b.amount, b.currency, b.period,
        b.day, b.intervalDays, b.month, b.lastTriggered, b.category, id, workspaceId
      ).run();
      if (!result.meta?.changes) throw new HttpError('Автоплатёж не найден', 404);
      return json({ ok: true });
    }

    if (path.startsWith('/api/regulars/') && method === 'DELETE') {
      const id = path.split('/')[3];
      const result = await env.DB.prepare(
        'DELETE FROM regulars WHERE id=? AND workspace_id=?'
      ).bind(id, workspaceId).run();
      if (!result.meta?.changes) throw new HttpError('Автоплатёж не найден', 404);
      return json({ ok: true });
    }

    return json({ error: 'Not found' }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error('Ошибка API', e);
    return json({ error: 'Внутренняя ошибка сервера' }, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const corsHeaders = getCorsHeaders(origin, env);

    // Предварительный CORS-запрос.
    if (request.method === 'OPTIONS') {
      if (origin && !corsHeaders) {
        return jsonResponse({ error: 'Origin not allowed' }, 403);
      }
      return new Response(null, { status: 204, headers: corsHeaders || {} });
    }

    // Запрос с чужого Origin не обрабатываем.
    if (origin && !corsHeaders) {
      return jsonResponse({ error: 'Origin not allowed' }, 403);
    }

    try {
      return await handleRequest(request, env, url, corsHeaders || {});
    } catch (e) {
      console.error('Необработанная ошибка Worker', e);
      return jsonResponse({ error: 'Внутренняя ошибка сервера' }, 500, corsHeaders || {});
    }
  },
};
