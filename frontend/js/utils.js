/* Утилиты (вспомогательные функции) */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/* ───────────────────────────────────────── Форматирование ───────────────────────────────────────── */
/** Форматирование числа: пробелы между разрядами, максимум 2 знака после запятой.
 * @example App.fmtNum(12345.678) // → '12 345,68'
 * @param {number} n - число
 * @returns {string} строка содержащая число с разрядами
 */
App.fmtNum = function fmtNum(n) {
    return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(n);
}

/** Форматирование суммы с символом валюты.
 * @example App.fmtMoney(1000, 'USD') // → '1 000 $'
 * @param {number} amount - сумма
 * @param {string} currency - валюта 'RUB' | 'USD' | 'VND'
 * @returns {string} строка с отформатированной суммой и символом валюты
 */
App.fmtMoney = function fmtMoney(amount, currency) {
    return App.fmtNum(amount) + ' ' + App.CURRENCY_SYMBOLS[currency];
}

/** Форматирование из даты Date() в строку
 * @example App.getLocalDateStr(Mon Dec 21 2026 22:40:50 GMT+0700 (Ховд, стандартное время)) // → 2026-12-21
 * @param {Date} [date] опционально, по умолчанию текущая дата и время
 * @returns {string} дата в виде строки формата 'YYYY-MM-DD'
 */
App.getLocalDateStr = function getLocalDateStr(date = new Date()) {
    return date.getFullYear() + '-' +                           // год из 4 цифр
        String(date.getMonth() + 1).padStart(2, '0') + '-' +    // месяц с ведущим нулем (например, '05', '10')
        String(date.getDate()).padStart(2, '0');                // день месяца с ведущим нулем
}

/** Форматирование из строки в дату Date()
 * @param {string} str строка вида 'YYYY-MM-DD'
 * @returns {Date} объект Date() (например, Mon Dec 21 2026 22:40:50 GMT+0700 (Ховд, стандартное время))
 */
App.parseLocalDate = function parseLocalDate(str) {
    const [y, m, d] = str.split('-').map(Number); // разрезает строку по дефисам и переводит строки в числа
    return new Date(y, m - 1, d); // создаёт локальную дату
}


/* ───────────────────────────────────────── Функции для работы с валютами ───────────────────────────────────────── */
/** Перевод суммы из любой валюты в рубли по сохранённым курсам.
 * Курсы:
 *   USD — рублей за 1 доллар;
 *   VND — рублей за 1000 донгов.
 * @param {number} amount — сумма
 * @param {string} currency — 'RUB' | 'USD' | 'VND'
 * @returns {number} сумма в рублях
 */
App.toRub = function toRub(amount, currency) {
    if (currency === 'RUB') return amount;
    if (currency === 'USD') return amount * App.state.rates.USD;
    if (currency === 'VND') return (amount / 1000) * App.state.rates.VND;
    return 0;
}

/** Перевод суммы из одной валюты в другую (через рубли).
 * @param {number} amount — сумма
 * @param {string} fromCur — исходная валюта
 * @param {string} toCur — целевая валюта
 * @returns {number} сконвертированная сумма
 */
App.convertCurrency = function convertCurrency(amount, fromCur, toCur) {
    if (fromCur === toCur) return amount;
    const rub = App.toRub(amount, fromCur);
    if (toCur === 'RUB') return rub;
    if (toCur === 'USD') return rub / App.state.rates.USD;
    if (toCur === 'VND') return (rub / App.state.rates.VND) * 1000;
    return 0;
}

/** Инициализация полей курсов валют и кнопки «Применить».
 * При нажатии «Применить»:
 *   1. Валидирует введённые значения.
 *   2. Обновляет App.state.rates.
 *   3. Сохраняет и перерисовывает зависимые блоки.
 * @returns {void}
 */
App.setupRates = function setupRates() {
    document.getElementById('rateUsd').value = App.state.rates.USD;
    document.getElementById('rateVnd').value = App.state.rates.VND;

    document.getElementById('saveRates').addEventListener('click', () => {
        const u = parseFloat(document.getElementById('rateUsd').value);
        const v = parseFloat(document.getElementById('rateVnd').value);
        if (isNaN(u) || isNaN(v) || u <= 0 || v <= 0) {
            alert('Введите корректные курсы');
            return;
        }
        App.state.rates.USD = u;
        App.state.rates.VND = v;
        App.saveLocalSettings();
        App.renderSummary();
        App.renderAccounts();
        App.renderStats();
        App.renderBudgets();
    });
}

/** Загрузка актуальных курсов с open.er-api.com.
 * API отдаёт курсы к доллару: 1 USD = X RUB, 1 USD = Y VND.
 * Нам нужно:
 *   USD → рублей за 1$       = rates.RUB
 *   VND → рублей за 1000₫    = (rates.RUB / rates.VND) * 1000
 * После загрузки автоматически нажимает «Применить».
 * @returns {Promise<void>}
 */
App.fetchOnlineRates = async function fetchOnlineRates() {
    const btn = document.getElementById('fetchRatesBtn');
    const oldText = btn.textContent;
    btn.textContent = '⏳ Загрузка...';
    btn.disabled = true;

    try {
        // Запрашиваем курсы к доллару
        const res = await fetch('https://open.er-api.com/v6/latest/USD');
        if (!res.ok) throw new Error('Ошибка сети');

        const data = await res.json();
        if (data.result !== 'success') throw new Error('Ошибка API');

        const rates = data.rates;
        const rubRate = rates.RUB; // Сколько рублей за 1 доллар
        const vndRate = rates.VND; // Сколько донгов за 1 доллар
        if (!rubRate || !vndRate) throw new Error('В API нет нужных валют');

        // Сколько рублей за 1000 донгов
        const vndtoRubFor1000 = (rubRate / vndRate) * 1000;

        // Подставляем в поля (округляем для красоты)
        document.getElementById('rateUsd').value = rubRate.toFixed(2);
        document.getElementById('rateVnd').value = vndtoRubFor1000.toFixed(4);

        // Автоматически применяем
        document.getElementById('saveRates').click();

        // Обновляем подсказку с датой
        const hintEl = btn.closest('.settings-group')?.querySelector('.hint');
        if (hintEl) {
            hintEl.innerHTML = `<span style="color: #43a047;">✅ Курсы обновлены из интернета!</span> Данные на: ${data.time_last_update_utc}`;
        }

    } catch (err) {
        console.error(err);
        alert('Не удалось загрузить курсы: ' + err.message);
    } finally {
        btn.textContent = oldText;
        btn.disabled = false;
    }
}


/* ───────────────────────────────────────── Нормализация данных ───────────────────────────────────────── */
/* D1 хранит поля в snake_case, а интерфейс и старые бэкапы используют */
/* camelCase. Эти функции приводят любые входные данные к одному формату.*/

/** Нормализация счета
 * Нужна для защиты - если данные приходят не полностью или в неверных типах
 * @param {Object} a счет
 * @returns нормализированный счет
 */
App.normalizeAccount = function normalizeAccount(a) {
    return {
        id: a.id != null ? String(a.id) : '',
        name: a.name != null ? String(a.name) : '',
        type: a.type,
        currency: a.currency || 'RUB',
        balance: Number(a.balance),
        note: a.note || ''
    };
}

/** Нормализация транзакции
 * Нужна для защиты - если данные приходят не полностью или в неверных типах
 * @param {Object} t транзакция
 * @returns нормализованная транзакция
 */
App.normalizeTransaction = function normalizeTransaction(t) {
    const rawAccountId = t.accountId ?? t.account_id;
    const rawToAccountId = t.toAccountId ?? t.to_account_id;
    const rawToAmount = t.toAmount ?? t.to_amount;

    return {
        id: t.id != null ? String(t.id) : undefined,
        accountId: rawAccountId != null ? String(rawAccountId) : '',
        toAccountId: rawToAccountId != null ? String(rawToAccountId) : null,
        type: t.type,
        amount: Number(t.amount),
        toAmount: rawToAmount == null ? null : Number(rawToAmount),
        category: t.category || '',
        date: t.date,
        currency: t.currency,
        toCurrency: t.toCurrency ?? t.to_currency ?? null,
        comment: t.comment || ''
    };
}

/** Нормализация бюджета (лимит)
 * Нужна для защиты - если данные приходят не полностью или в неверных типах
 * @param {Object} b бюджет (лимит)
 * @returns нормализованный лимит
 */
App.normalizeBudget = function normalizeBudget(b) {
    const rawLimit = b.limit ?? b.limit_amount;
    return {
        category: b.category != null ? String(b.category) : '',
        limit: rawLimit == null ? NaN : Number(rawLimit),
        currency: b.currency || 'RUB'
    };
}

/** Нормализация автоплатежа
 * Нужна для защиты - если данные приходят не полностью или в неверных типах
 * @param {Object} r автоплатеж
 * @returns нормализованный автоплатеж
 */
App.normalizeRegular = function normalizeRegular(r) {
    const rawAccountId = r.accountId ?? r.account_id;
    const rawIntervalDays = r.intervalDays ?? r.interval_days;
    const rawDay = r.day ?? null;
    const rawMonth = r.month ?? null;

    return {
        id: r.id != null ? String(r.id) : undefined,
        title: r.title != null ? String(r.title) : '',
        type: r.type,
        accountId: rawAccountId != null ? String(rawAccountId) : '',
        amount: Number(r.amount),
        currency: r.currency,
        period: r.period,
        day: rawDay == null ? null : Number(rawDay),
        intervalDays: rawIntervalDays == null ? null : Number(rawIntervalDays),
        month: rawMonth == null ? null : Number(rawMonth),
        lastTriggered: r.lastTriggered ?? r.last_triggered ?? '',
        category: r.category || ''
    };
}

/** Нормализация бэкапа
 * 
 * @param {Object} raw бэкап
 * @returns нормализованный бэкап
 */
App.normalizeBackup = function normalizeBackup(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Файл не похож на бэкап финансового менеджера');
    }

    const list = value => Array.isArray(value) ? value : [];
    const categories = raw.customCategories && typeof raw.customCategories === 'object'
        ? {
            expense: Array.isArray(raw.customCategories.expense) ? raw.customCategories.expense : [],
            income: Array.isArray(raw.customCategories.income) ? raw.customCategories.income : []
        }
        : null;

    return {
        accounts: list(raw.accounts).map(App.normalizeAccount),
        transactions: list(raw.transactions).map(App.normalizeTransaction),
        budgets: list(raw.budgets).map(App.normalizeBudget),
        regulars: list(raw.regulars).map(App.normalizeRegular),
        rates: raw.rates && typeof raw.rates === 'object' ? raw.rates : null,
        customCategories: categories
    };
}


/* ───────────────────────────────────────── Другое ───────────────────────────────────────── */
/** Получение имени месяца по номеру месяца
 * @param {number} monthIndex - номер месяца-1
 * @returns месяц или ничего
 */
App.getMonthName = function getMonthName(monthIndex) {
    const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    return months[monthIndex] || '';
}

/** Экранирование HTML-спецсимволов для защиты от XSS.
 * 
 * Эта функция превращает потенциально опасный HTML-код 
 * (символы <, >, &) в обычный безопасный текст (HTML-коды 
 * &lt;, &gt;, &amp;), чтобы злоумышленники не могли взломать 
 * сайт через поля ввода.
 * 
 * Использует «трюк»: создаёт div, кладёт текст в textContent
 * (браузер автоматически экранирует), затем читает innerHTML.
 * 
 * Эту функцию нужно применять везде, где данные от пользователя 
 * попадают внутрь innerHTML или insertAdjacentHTML.
 * Кавычки тоже экранируются, поэтому результат можно безопасно
 * вставлять в значения HTML-атрибутов (value="...", data-...="...").
 * @example App.escapeHtml('<b>hi</b>') // → '&lt;b&gt;hi&lt;/b&gt;'
 * @param {string} s полученная от пользователя строка
 * @returns {string} безопасная строка
 */
App.escapeHtml = function escapeHtml(s) {
    const d = document.createElement('div'); // в оперативной памяти создаётся пустой невидимый тег <div>
    d.textContent = s == null ? '' : String(s); // браузер сам заменит &, < и >
    return d.innerHTML // возвращаем HTML-строку с уже обезвреженным текстом
        .replace(/"/g, '&quot;')  // кавычки важны внутри HTML-атрибутов
        .replace(/'/g, '&#39;');
}
