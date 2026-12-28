/* Слой данных: запросы к API (D1), локальные настройки в localStorage,
 * экспорт/импорт JSON-бэкапов и CRUD-обёртки для сущностей. */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/* ───────────────────────────────────────── Сохранение и загрузка ───────────────────────────────────────── */
/** Сохранение курсов валют и пользовательских категорий в память браузера (localStorage)*/
App.saveLocalSettings = function saveLocalSettings() {
    const local = {
        rates: App.state.rates,
        customCategories: App.state.customCategories
    };
    try {
        localStorage.setItem(App.getStorageKey(), JSON.stringify(local));
    } catch (e) {
        console.warn('Не удалось сохранить локальные настройки', e);
    }
}

/** Отправление HTTP-запросов к API, проверка ответа.
 * Авторизация теперь идёт через сессионный токен конкретного пользователя
 * (заголовок Authorization: Bearer …), а выбранное семейное пространство —
 * через X-Workspace-Id. Сервер сам проверяет доступ к пространству.
 * @param {string} path — путь API, например '/api/accounts'
 * @param {string} [method='GET'] — HTTP-метод
 * @param {Object|null} [body=null] — тело запроса для POST/PUT
 * @param {Object} [options] — { noAuth, noAuthRedirect } для служебных запросов входа
 * @returns {Promise<any>} распарсенный JSON-ответ сервера
 * @throws {Error} если сервер вернул ошибку или запрос не удался
 */
App.apiRequest = async function apiRequest(path, method = 'GET', body = null, options = {}) {
    const headers = {};
    if (body !== null) headers['Content-Type'] = 'application/json';

    if (!options.noAuth) {
        if (App.auth && App.auth.token) {
            headers['Authorization'] = `Bearer ${App.auth.token}`;
        }
        if (App.auth && App.auth.workspaceId) {
            headers['X-Workspace-Id'] = String(App.auth.workspaceId);
        }
    }

    const res = await fetch(App.API_URL + path, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : null,
        cache: 'no-store'
    });

    if (!res.ok) {
        let message = await res.text();
        try {
            const parsed = JSON.parse(message);
            message = parsed.error || message;
        } catch {
            // Ответ не JSON — оставляем текст как есть.
        }
        const error = new Error(message || `HTTP ${res.status}`);
        error.status = res.status;
        if (res.status === 401 && !options.noAuth && !options.noAuthRedirect
            && typeof App.handleAuthExpired === 'function') {
            App.handleAuthExpired();
        }
        throw error;
    }
    return res.json();
}

/** Загрузка данных из БД */
App.load = async function load() {
    // Ошибки загрузки с сервера не глотаем: init() и importData()
    // должны знать, что App.state не синхронизирован с D1.
    const [accounts, transactions, budgets, regulars] = await Promise.all([
        App.apiRequest('/api/accounts'),
        App.apiRequest('/api/transactions'),
        App.apiRequest('/api/budgets'),
        App.apiRequest('/api/regulars')
    ]);

    App.state.accounts = accounts.map(App.normalizeAccount);
    App.state.transactions = transactions.map(App.normalizeTransaction);
    App.state.budgets = budgets.map(App.normalizeBudget);
    App.state.regulars = regulars.map(App.normalizeRegular);

    // Курсы и пользовательские категории по-прежнему храним локально.
    let local = null;
    try {
        local = localStorage.getItem(App.getStorageKey());
    } catch (e) {
        console.warn('localStorage недоступен', e);
    }
    if (local) {
        try {
            const parsed = JSON.parse(local);
            App.state.rates = {
                USD: Number(parsed.rates?.USD) || 90,
                VND: Number(parsed.rates?.VND) || 3.6
            };
            App.state.customCategories = {
                expense: Array.isArray(parsed.customCategories?.expense)
                    ? parsed.customCategories.expense : [],
                income: Array.isArray(parsed.customCategories?.income)
                    ? parsed.customCategories.income : []
            };
        } catch (e) {
            console.warn('Некорректные локальные настройки, используются значения по умолчанию', e);
        }
    }
}

/** Экспорт всех данных в JSON-файл.
 * Если браузер поддерживает showSaveFilePicker() — показывает диалог
 * «Сохранить как…». Иначе — скачивает файл в папку загрузок.
 * @returns {Promise<void>}
 */
App.exportData = async function exportData() {
    const dataStr = JSON.stringify(App.state, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const filename = `finance_backup_${new Date().toISOString().slice(0, 10)}.json`;

    // Проверяем, поддерживает ли браузер современный диалог
    if (window.showSaveFilePicker) {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: filename,
                types: [{
                    description: 'JSON Файлы',
                    accept: { 'application/json': ['.json'] },
                }],
                // startIn: 'downloads', // Можно указать 'documents' или 'desktop'
            });

            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();

            // Опционально: показать уведомление
            console.log('Файл сохранен');
        } catch (err) {
            if (err.name !== 'AbortError') {
                alert('Ошибка сохранения: ' + err.message);
            }
        }
    } else {
        // Запасной вариант для старых браузеров (скачает в Загрузки)
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }
}

/** Открытие модального окна импорта.
 * @param {string} fileName — имя выбранного файла для показа пользователю
 */
App.openImportModal = function openImportModal(fileName) {
    const modal = document.getElementById('importModal');
    const title = document.getElementById('importModalTitle');
    const status = document.getElementById('importStatus');
    const fill = document.getElementById('importProgressFill');
    const progress = document.getElementById('importProgress');
    const text = document.getElementById('importProgressText');
    const closeBtn = document.getElementById('importCloseBtn');

    title.textContent = '📥 Загрузка бэкапа';
    status.className = 'import-status';
    status.textContent = 'Подготовка к импорту…';
    fill.className = 'import-progress-fill';
    fill.style.width = '0%';
    progress.setAttribute('aria-valuenow', '0');
    text.textContent = fileName ? `Файл: ${fileName}` : '';
    closeBtn.style.display = 'none';
    modal.classList.add('active');
}

/** Закрытие модального окна импорта.
 * Пока идёт импорт, окно закрыть нельзя.
 * @returns {void}
 */
App.closeImportModal = function closeImportModal() {
    if (App.ui.isImporting) return;
    document.getElementById('importModal').classList.remove('active');
}

/** Обновляет полосу прогресса и подпись текущего этапа импорта.
 * @param {number} done — сколько шагов уже выполнено
 * @param {number} total — общее количество шагов
 * @param {string} [label] — подпись этапа («Загрузка операций…» и т.п.)
 * @returns {void}
 */
App.updateImportProgress = function updateImportProgress(done, total, label) {
    const status = document.getElementById('importStatus');
    const fill = document.getElementById('importProgressFill');
    const progress = document.getElementById('importProgress');
    const text = document.getElementById('importProgressText');
    const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

    if (label) status.textContent = label;
    fill.classList.remove('success', 'error');
    fill.style.width = `${percent}%`;
    progress.setAttribute('aria-valuenow', String(percent));
    text.textContent = total > 0
        ? `Обработано ${done} из ${total} (${percent}%)`
        : '';
}

/** Показывает итог импорта в модальном окне: успех или ошибку.
 * @param {'success'|'error'} type — тип результата
 * @param {string} message — текст сообщения
 * @returns {void}
 */
App.showImportResult = function showImportResult(type, message) {
    const modal = document.getElementById('importModal');
    const title = document.getElementById('importModalTitle');
    const status = document.getElementById('importStatus');
    const fill = document.getElementById('importProgressFill');
    const progress = document.getElementById('importProgress');
    const text = document.getElementById('importProgressText');
    const closeBtn = document.getElementById('importCloseBtn');

    modal.classList.add('active');
    status.className = `import-status ${type}`;
    status.textContent = message;
    fill.className = `import-progress-fill ${type}`;
    fill.style.width = '100%';
    progress.setAttribute('aria-valuenow', '100');
    text.textContent = '';
    title.textContent = type === 'success' ? '✅ Импорт завершён' : '❌ Ошибка импорта';
    closeBtn.textContent = type === 'success' ? 'Закрыть' : 'Понятно';
    closeBtn.style.display = 'inline-flex';
    App.ui.isImporting = false;
    closeBtn.focus();
}

/** Удаляет все текущие записи с сервера. Используется перед импортом.
 * @param {() => void} [onProgress] — вызывается после каждого удаления
 * @returns {Promise<void>}
 */
App.wipeServerData = async function wipeServerData(onProgress) {
    for (const t of App.state.transactions) {
        await App.deleteTransactionApi(t.id);
        onProgress?.();
    }
    for (const r of App.state.regulars) {
        await App.deleteRegularApi(r.id);
        onProgress?.();
    }
    for (const b of App.state.budgets) {
        await App.deleteBudgetApi(b.category);
        onProgress?.();
    }
    for (const a of App.state.accounts) {
        await App.deleteAccountApi(a.id);
        onProgress?.();
    }
    App.state.transactions = [];
    App.state.regulars = [];
    App.state.budgets = [];
    App.state.accounts = [];
}

/** Проверяет нормализованный бэкап перед импортом: обязательные поля,
 * типы, валюты, ссылки на счета и уникальность бюджетов.
 * Бросает Error с понятным текстом, если данные некорректны.
 * @param {Object} backup — результат App.normalizeBackup()
 * @returns {void}
 */
App.validateBackup = function validateBackup(backup) {
    const accountTypes = new Set(['cash', 'card', 'credit', 'deposit']);
    const currencies = new Set(['RUB', 'USD', 'VND']);
    const txTypes = new Set(['expense', 'income', 'transfer']);
    const periods = new Set(['daily', 'weekly', 'monthly', 'yearly', 'custom']);
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;

    const accountIds = new Set();
    for (const a of backup.accounts) {
        if (!a.id) throw new Error('У счёта отсутствует id');
        if (accountIds.has(a.id)) throw new Error(`Повторяющийся id счёта: ${a.id}`);
        accountIds.add(a.id);
        if (!a.name.trim()) throw new Error('У счёта отсутствует название');
        if (!accountTypes.has(a.type)) throw new Error(`Неизвестный тип счёта: ${a.type}`);
        if (!currencies.has(a.currency)) throw new Error(`Неизвестная валюта счёта: ${a.currency}`);
        if (!Number.isFinite(a.balance)) throw new Error(`Некорректный баланс счёта: ${a.name}`);
    }

    for (const t of backup.transactions) {
        if (!txTypes.has(t.type)) throw new Error('Неизвестный тип операции');
        if (!Number.isFinite(t.amount) || t.amount <= 0) throw new Error('Некорректная сумма операции');
        if (!dateRe.test(t.date || '')) throw new Error(`Некорректная дата операции: ${t.date}`);
        if (!currencies.has(t.currency)) throw new Error(`Неизвестная валюта операции: ${t.currency}`);
        if (!accountIds.has(t.accountId)) throw new Error(`Операция ссылается на несуществующий счёт: ${t.accountId}`);

        if (t.type === 'transfer') {
            if (!accountIds.has(t.toAccountId)) throw new Error('Перевод ссылается на несуществующий счёт получателя');
            if (!Number.isFinite(t.toAmount) || t.toAmount <= 0) throw new Error('Некорректная сумма зачисления');
            if (!currencies.has(t.toCurrency)) throw new Error(`Неизвестная валюта зачисления: ${t.toCurrency}`);
        }
    }

    const budgetCategories = new Set();
    for (const b of backup.budgets) {
        if (!b.category.trim()) throw new Error('У бюджета отсутствует категория');
        const category = b.category.trim();
        if (budgetCategories.has(category)) throw new Error(`Дубликат бюджета: ${category}`);
        budgetCategories.add(category);
        if (!Number.isFinite(b.limit) || b.limit <= 0) throw new Error(`Некорректный лимит бюджета: ${b.category}`);
        if (!currencies.has(b.currency)) throw new Error(`Неизвестная валюта бюджета: ${b.category}`);
    }

    for (const r of backup.regulars) {
        if (!r.title.trim()) throw new Error('У автоплатежа отсутствует название');
        if (!['expense', 'income'].includes(r.type)) throw new Error('Неверный тип автоплатежа');
        if (!accountIds.has(r.accountId)) throw new Error(`Автоплатёж ссылается на несуществующий счёт: ${r.title}`);
        if (!Number.isFinite(r.amount) || r.amount <= 0) throw new Error(`Некорректная сумма автоплатежа: ${r.title}`);
        if (!currencies.has(r.currency)) throw new Error(`Неизвестная валюта автоплатежа: ${r.title}`);
        if (!periods.has(r.period)) throw new Error(`Неизвестный период автоплатежа: ${r.title}`);

        if ((r.period === 'monthly' || r.period === 'yearly')
            && (!Number.isInteger(r.day) || r.day < 1 || r.day > 31)) {
            throw new Error(`Некорректный день автоплатежа: ${r.title}`);
        }
        if (r.period === 'yearly' && r.month != null && (r.month < 0 || r.month > 11)) {
            throw new Error(`Некорректный месяц автоплатежа: ${r.title}`);
        }
        if (r.period === 'custom' && (!Number.isInteger(r.intervalDays) || r.intervalDays < 1)) {
            throw new Error(`Некорректный интервал автоплатежа: ${r.title}`);
        }
    }
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Импорт данных из JSON-файла.
 *
 * Читает файл, парсит JSON, подменяет App.state, сохраняет и перерисовывает
 * все блоки интерфейса. Сбрасывает value у input, чтобы можно было
 * выбрать тот же файл повторно.
 * @param {Event} event — событие change у <input type="file">
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.importData = async function importData(e) {
    if (App.ui.isImporting) return;

    if (App.auth && App.auth.currentWorkspace
        && App.auth.currentWorkspace.plan === 'limited') {
        App.showImportResult(
            'error',
            'Импорт бэкапа недоступен в демо-режиме. Можно создать не более 50 записей. ' +
            'Полный доступ к семейному пространству выдаёт администратор.'
        );
        e.target.value = '';
        return;
    }

    const file = e.target.files[0];
    if (!file) return;

    let backup;
    try {
        const text = await file.text();
        backup = App.normalizeBackup(JSON.parse(text));
        App.validateBackup(backup);
    } catch (err) {
        App.showImportResult('error', 'Некорректный или повреждённый бэкап: ' + err.message);
        e.target.value = '';
        return;
    }

    if (!confirm('Импорт перезапишет текущие данные на сервере. Продолжить?')) {
        e.target.value = '';
        return;
    }

    App.ui.isImporting = true;
    App.openImportModal(file.name);

    try {
        // ── 0. Синхронизируем App.state с сервером и чистим его
        // Важно: делаем load() до wipeServerData(), чтобы удалить именно
        // то, что реально есть в D1. Если загрузка упала — сервер не трогаем.
        document.getElementById('importStatus').textContent = 'Синхронизация с сервером…';
        await App.load();

        // Считаем общее количество шагов: подготовка + удаление старых
        // записей + загрузка новых + финальная перезагрузка данных.
        const oldCount = App.state.transactions.length + App.state.regulars.length
            + App.state.budgets.length + App.state.accounts.length;
        const newCount = backup.accounts.length + backup.transactions.length
            + backup.budgets.length + backup.regulars.length;
        const totalSteps = 2 + oldCount + newCount;
        let doneSteps = 1;

        App.updateImportProgress(doneSteps, totalSteps, 'Очистка старых данных…');
        await App.wipeServerData(() => {
            doneSteps++;
            App.updateImportProgress(doneSteps, totalSteps, 'Очистка старых данных…');
        });

        // ── 1. Счета: создаём заново, запоминаем соответствие старый id → новый
        App.updateImportProgress(doneSteps, totalSteps, 'Загрузка счетов…');
        const accIdMap = {};
        for (const a of backup.accounts) {
            const { id: oldId, ...rest } = a;
            const { id: newId } = await App.apiRequest('/api/accounts', 'POST', rest);
            accIdMap[oldId] = newId;
            doneSteps++;
            App.updateImportProgress(doneSteps, totalSteps, 'Загрузка счетов…');
        }

        // ── 2. Транзакции: подменяем accountId / toAccountId через маппинг
        App.updateImportProgress(doneSteps, totalSteps, 'Загрузка операций…');
        for (const t of backup.transactions) {
            const { id: oldId, ...rest } = t;
            rest.accountId = accIdMap[t.accountId] ?? t.accountId;
            if (t.toAccountId) rest.toAccountId = accIdMap[t.toAccountId] ?? t.toAccountId;
            await App.apiRequest('/api/transactions', 'POST', rest);
            doneSteps++;
            App.updateImportProgress(doneSteps, totalSteps, 'Загрузка операций…');
        }

        // ── 3. Бюджеты: id не нужен, ключ — category
        App.updateImportProgress(doneSteps, totalSteps, 'Загрузка бюджетов…');
        for (const b of backup.budgets) {
            const { id: _ignore, ...rest } = b;
            await App.apiRequest('/api/budgets', 'POST', rest);
            doneSteps++;
            App.updateImportProgress(doneSteps, totalSteps, 'Загрузка бюджетов…');
        }

        // ── 4. Автоплатежи: тоже маппим accountId
        App.updateImportProgress(doneSteps, totalSteps, 'Загрузка автоплатежей…');
        for (const r of backup.regulars) {
            const { id: oldId, ...rest } = r;
            rest.accountId = accIdMap[r.accountId] ?? r.accountId;
            await App.apiRequest('/api/regulars', 'POST', rest);
            doneSteps++;
            App.updateImportProgress(doneSteps, totalSteps, 'Загрузка автоплатежей…');
        }

        // ── 5. Локальные настройки (курсы, кастомные категории) — в localStorage
        if (backup.rates) {
            App.state.rates = {
                USD: Number(backup.rates.USD) || App.state.rates.USD || 90,
                VND: Number(backup.rates.VND) || App.state.rates.VND || 3.6
            };
        }
        if (backup.customCategories) {
            App.state.customCategories = backup.customCategories;
        }
        App.saveLocalSettings();

        // ── 6. Перезагружаем всё с сервера и перерисовываем
        doneSteps++;
        App.updateImportProgress(doneSteps, totalSteps, 'Загрузка данных с сервера…');
        await App.load();
        App.renderAll();
        App.updateCategorySelects();

        App.showImportResult('success', 'Данные успешно загружены. Импорт завершён.');
    } catch (err) {
        console.error(err);
        document.getElementById('importStatus').textContent = 'Ошибка импорта. Восстановление состояния…';
        // После wipeServerData() App.state пуст. Перечитываем сервер,
        // иначе повторный импорт не сможет удалить частично вставленные записи
        // и упадёт, например, на UNIQUE constraint budgets.category.
        try {
            await App.load();
            App.renderAll();
            App.updateCategorySelects();
        } catch (reloadErr) {
            console.error('Не удалось перечитать данные после ошибки импорта', reloadErr);
        }
        App.showImportResult('error', 'Не удалось импортировать данные: ' + err.message);
    } finally {
        App.ui.isImporting = false;
        e.target.value = ''; // чтобы можно было выбрать тот же файл повторно
    }
}

/* ───────────────────────────────────────── CRUD функции ───────────────────────────────────────── */
/** Сохранение счета в БД
 * @param {Object} account — данные счёта
 */
App.saveAccount = async function saveAccount(account) {
    if (account.id) {
        await App.apiRequest(`/api/accounts/${account.id}`, 'PUT', account);
    } else {
        const { id } = await App.apiRequest('/api/accounts', 'POST', account);
        account.id = id;
    }
}

/** Удаление счета из БД
 * @param {string} id — id счёта
 */
App.deleteAccountApi = async function deleteAccountApi(id) {
    await App.apiRequest(`/api/accounts/${id}`, 'DELETE');
}

/** Сохранение транзакции
 * @param {Object} tx — данные операции
 */
App.saveTransaction = async function saveTransaction(tx) {
    if (tx.id) {
        await App.apiRequest(`/api/transactions/${tx.id}`, 'PUT', tx);
    } else {
        const { id } = await App.apiRequest('/api/transactions', 'POST', tx);
        tx.id = id;
    }
}

/** Удаление транзакции
 * @param {string} id — id операции
 */
App.deleteTransactionApi = async function deleteTransactionApi(id) {
    await App.apiRequest(`/api/transactions/${id}`, 'DELETE');
}

/** Сохранение бюджета (лимита)
 * @param {Object} budget — объект бюджета { category, limit, currency }
 * @param {string|null} [oldCategory=null] — прежняя категория при переименовании
 */
App.saveBudget = async function saveBudget(budget, oldCategory = null) {
    if (oldCategory) {
        await App.apiRequest(`/api/budgets/${encodeURIComponent(oldCategory)}`, 'PUT', budget);
    } else {
        await App.apiRequest('/api/budgets', 'POST', budget);
    }
}

/** Удаление бюджета (лимита)
 * @param {string} category — категория бюджета
 */
App.deleteBudgetApi = async function deleteBudgetApi(category) {
    await App.apiRequest(`/api/budgets/${encodeURIComponent(category)}`, 'DELETE');
}

/** Сохранение автоплатежа
 * @param {Object} reg — данные автоплатежа
 */
App.saveRegular = async function saveRegular(reg) {
    if (reg.id) {
        await App.apiRequest(`/api/regulars/${reg.id}`, 'PUT', reg);
    } else {
        const { id } = await App.apiRequest('/api/regulars', 'POST', reg);
        reg.id = id;
    }
}

/** Удаление автоплатежа
 * @param {string} id — id автоплатежа
 */
App.deleteRegularApi = async function deleteRegularApi(id) {
    await App.apiRequest(`/api/regulars/${id}`, 'DELETE');
}
