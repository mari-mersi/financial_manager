/** Работа с транзакциями */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/** Чтение и валидация общих полей формы операции (тип, дата, категория, комментарий).
 * Категория берётся с приоритетом: если пользователь ввёл своё значение
 * в input — берём его, иначе — значение из select.
 * @returns {{ok: boolean, type?: string, date?: string, category?: string, comment?: string, error?: string}}
 *   ok: false — валидация не прошла, error содержит текст ошибки. 
 */
App.readCommonTxFields = function readCommonTxFields() {
    const type = document.getElementById('txType').value;
    const date = document.getElementById('txDate').value;
    const comment = document.getElementById('txComment').value.trim();

    const categorySelectVal = document.getElementById('txCategorySelect')
        ? document.getElementById('txCategorySelect').value
        : '';
    const categoryInputVal = document.getElementById('txCategory').value.trim();

    // Приоритет: своя категория > выбранная из списка
    const category = categoryInputVal || categorySelectVal;

    if (!date) {
        return { ok: false, error: 'Выберите дату' };
    }

    return { ok: true, type, date, category, comment };
}

/** Обработка перевода: списание с одного счёта, зачисление на другой,
 * запись операции в App.state.transactions.
 * @param {{date: string, category: string, comment: string}} base — общие поля
 * @returns {{ok: boolean, error?: string}}
 */
App.processTransfer = async function processTransfer(base) {
    const fromId = document.getElementById('txFromAccount').value;
    const toId = document.getElementById('txToAccount').value;
    const fromAmount = parseFloat(document.getElementById('txFromAmount').value);
    const toAmount = parseFloat(document.getElementById('txToAmount').value);

    if (fromId === toId) return { ok: false, error: 'Выберите разные счета для перевода' };
    if (isNaN(fromAmount) || fromAmount <= 0) return { ok: false, error: 'Введите сумму списания' };
    if (isNaN(toAmount) || toAmount <= 0) return { ok: false, error: 'Введите сумму зачисления' };

    const fromAcc = App.state.accounts.find(a => a.id === fromId);
    const toAcc = App.state.accounts.find(a => a.id === toId);
    if (!fromAcc || !toAcc) return { ok: false, error: 'Счёт не найден' };

    fromAcc.balance -= fromAmount;
    toAcc.balance += toAmount;

    const tx = {
        type: 'transfer',
        accountId: fromId,
        toAccountId: toId,
        amount: fromAmount,
        toAmount: toAmount,
        category: base.category || 'Перевод',
        date: base.date,
        currency: fromAcc.currency,
        toCurrency: toAcc.currency,
        comment: base.comment
    };

    // сохраняем операцию на сервер — id вернёт Worker
    const { id } = await App.apiRequest('/api/transactions', 'POST', tx);
    App.state.transactions.push({ ...tx, id });

    // обновляем балансы счетов на сервере
    await App.saveAccount(fromAcc);
    await App.saveAccount(toAcc);

    return { ok: true };
}

/** Обработка расхода/дохода: изменение баланса одного счёта
 * и запись операции в App.state.transactions.
 * @param {{type: string, date: string, category: string, comment: string}} base — общие поля
 * @returns {{ok: boolean, error?: string}}
 */
App.processIncomeExpense = async function processIncomeExpense(base) {
    const accountId = document.getElementById('txAccount').value;
    const amount = parseFloat(document.getElementById('txAmount').value);

    if (!accountId) return { ok: false, error: 'Сначала добавьте хотя бы один счёт!' };
    if (isNaN(amount) || amount <= 0) return { ok: false, error: 'Введите корректную сумму' };

    const acc = App.state.accounts.find(a => a.id === accountId);
    if (!acc) return { ok: false, error: 'Счёт не найден' };

    if (base.type === 'expense') acc.balance -= amount;
    else acc.balance += amount;

    const tx = {
        accountId,
        type: base.type,
        amount,
        category: base.category,
        date: base.date,
        currency: acc.currency,
        comment: base.comment
    };

    const { id } = await App.apiRequest('/api/transactions', 'POST', tx);
    App.state.transactions.push({ ...tx, id });

    await App.saveAccount(acc);  // обновляем баланс счёта на сервере

    return { ok: true };
}

/** Очистка полей формы новой операции после успешного добавления.
 * @returns {void}
 */
App.clearTxForm = function clearTxForm() {
    document.getElementById('txAmount').value = '';
    document.getElementById('txFromAmount').value = '';
    document.getElementById('txToAmount').value = '';
    document.getElementById('txCategory').value = '';
    document.getElementById('txCategorySelect').value = '';
    document.getElementById('txComment').value = '';
    document.getElementById('txError').textContent = '';
}

/* ───────────────────────────────────────── CRUD функции ───────────────────────────────────────── */
/** Добавление операции.
 * Читает форму → валидирует → делегирует обработку в
 * processTransfer() или processIncomeExpense() → сохраняет и перерисовывает.
 * @returns {void}
 */
App.addTransaction = async function addTransaction() {
    const errorEl = document.getElementById('txError');

    const base = App.readCommonTxFields();
    if (!base.ok) { errorEl.textContent = base.error; return; }

    let result;
    try {
        result = base.type === 'transfer'
            ? await App.processTransfer(base)
            : await App.processIncomeExpense(base);
    } catch (error) {
        // Например, сервер отклонил операцию из-за лимита записей.
        // Перезагружаем данные, чтобы локальные балансы не разошлись с D1.
        errorEl.textContent = error.message || 'Не удалось добавить операцию';
        try {
            await App.load();
            App.renderAll();
        } catch (reloadError) {
            console.error('Не удалось перечитать данные после ошибки операции', reloadError);
        }
        return;
    }

    if (!result.ok) { errorEl.textContent = result.error; return; }

    App.renderSummary();
    App.renderAccounts();
    App.renderTransactions();
    App.renderAccountSelect();
    App.renderStats();
    App.renderBudgets();
    App.renderHistoryCategoryFilter();

    if (base.type === 'expense' || base.type === 'income') {
        App.rememberCustomCategory(base.type, base.category);
        App.updateCategorySelects();
    }

    App.clearTxForm();
}

/** Удаление операции с возвратом баланса счёта в исходное состояние.
 * Для перевода: возвращаем на счёт-источник, списываем со счёта-получателя.
 * Для расхода/дохода: инвертируем исходное изменение баланса.
 * @param {string} id — id операции
 * @returns {void}
 */
App.deleteTransaction = async function deleteTransaction(id) {
    if (!confirm('Удалить эту операцию? Баланс счёта будет скорректирован.')) return;

    const txIndex = App.state.transactions.findIndex(t => t.id === id);
    if (txIndex === -1) return;

    const tx = App.state.transactions[txIndex];

    if (tx.type === 'transfer') {
        const fromAcc = App.state.accounts.find(a => a.id === tx.accountId);
        const toAcc = App.state.accounts.find(a => a.id === tx.toAccountId);

        if (fromAcc) fromAcc.balance += tx.amount;
        if (toAcc) toAcc.balance -= tx.toAmount;

        if (fromAcc) await App.saveAccount(fromAcc);
        if (toAcc) await App.saveAccount(toAcc);
    } else {
        const acc = App.state.accounts.find(a => a.id === tx.accountId);
        if (acc) {
            if (tx.type === 'expense') acc.balance += tx.amount;
            else acc.balance -= tx.amount;
            await App.saveAccount(acc);
        }
    }

    await App.deleteTransactionApi(id);
    App.state.transactions.splice(txIndex, 1);

    App.renderSummary();
    App.renderAccounts();
    App.renderTransactions();
    App.renderAccountSelect();
    App.renderStats();
    App.renderBudgets();
    App.renderHistoryCategoryFilter();
}

/** Переключение интерфейса между режимами:
 *   — «Расход/Доход» — один счёт (singleAccountRow);
 *   — «Перевод» — два счёта (transferRow).
 * @returns {void}
 */
App.toggleTxType = function toggleTxType() {
    const type = document.getElementById('txType').value;
    const isTransfer = (type === 'transfer');

    // Переключаем видимость полей для обычной операции и перевода
    document.getElementById('singleAccountRow').style.display = isTransfer ? 'none' : 'grid';
    document.getElementById('transferRow').style.display = isTransfer ? 'grid' : 'none';

    // Обновляем категории (если пользователь добавил новую категорию)
    App.updateCategorySelects();

    // Сбрасываем сообщение об ошибке
    document.getElementById('txError').textContent = '';
}

/** Открытие модального окна редактирования операции.
 * Заполняет поля модалки данными выбранной операции.
 * @param {string} id — id операции
 * @returns {void}
 */
App.openEditModal = function openEditModal(id) {
    const tx = App.state.transactions.find(t => t.id === id);
    if (!tx) return;

    App.ui.currentEditTxId = id;

    // Обновляем select категорий под тип операции
    App.updateEditCategorySelects(tx.type);

    // Если категория есть в списке — ставим её в select, иначе — в input
    const allCats = App.getAllCategories(tx.type === 'income' ? 'income' : 'expense');
    const catInList = allCats.includes(tx.category);

    document.getElementById('editCategorySelect').value = catInList ? tx.category : '';
    document.getElementById('editCategory').value = catInList ? '' : (tx.category || '');

    document.getElementById('editAmount').value = tx.amount;
    document.getElementById('editDate').value = tx.date;
    document.getElementById('editComment').value = tx.comment || '';

    document.getElementById('editModal').classList.add('active');
}

/** Закрытие модального окна редактирования операции.
 * @returns {void}
 */
App.closeEditModal = function closeEditModal() {
    document.getElementById('editModal').classList.remove('active');
    App.ui.currentEditTxId = null;
}

/** Сохранение изменений отредактированной операции.
 * Алгоритм:
 *   1. Откатываем старое изменение баланса (как при удалении).
 *   2. Применяем новое изменение баланса.
 *   3. Обновляем поля операции.
 * @returns {void}
 */
App.saveEditModal = async function saveEditModal() {
    if (!App.ui.currentEditTxId) return;

    const newAmount = parseFloat(document.getElementById('editAmount').value);
    const newComment = document.getElementById('editComment').value.trim();
    const selectVal = document.getElementById('editCategorySelect').value;
    const inputVal = document.getElementById('editCategory').value.trim();
    const newCategory = inputVal || selectVal;
    const newDate = document.getElementById('editDate').value;

    if (isNaN(newAmount) || newAmount <= 0) { alert('Введите корректную сумму'); return; }
    if (!newDate) { alert('Выберите дату'); return; }

    const tx = App.state.transactions.find(t => t.id === App.ui.currentEditTxId);
    if (!tx) {
        App.closeEditModal();
        return;
    }
    const acc = App.state.accounts.find(a => a.id === tx.accountId);
    if (!acc) {
        alert('Счёт этой операции не найден');
        return;
    }

    // TODO: для перевода нет кнопки редактирования нужно будет потом добавить

    if (tx && acc) {
        if (tx.type === 'expense') acc.balance += tx.amount;
        else acc.balance -= tx.amount;

        if (tx.type === 'expense') acc.balance -= newAmount;
        else acc.balance += newAmount;

        tx.amount = newAmount;
        tx.category = newCategory;
        tx.date = newDate;
        tx.comment = newComment;

        if (tx.type === 'expense' || tx.type === 'income') {
            App.rememberCustomCategory(tx.type, newCategory);
        }

        // сохраняем изменения на сервере
        await App.saveAccount(acc);
        await App.saveTransaction(tx);

        App.renderSummary();
        App.renderAccounts();
        App.renderTransactions();
        App.closeEditModal();
        App.renderStats();
        App.renderBudgets();
        App.renderHistoryCategoryFilter();
        App.updateCategorySelects();
    }
}


/* ───────────────────────────────────────── Отрисовка истории операций ───────────────────────────────────────── */
/** Фильтрация операций по всем активным фильтрам истории:
 * поиск, тип, категория, период.
 * @returns {Array<Object>} отфильтрованный массив операций
 */
App.filterTransactions = function filterTransactions() {
    const period = document.getElementById('histPeriod').value;
    const typeFilter = document.getElementById('histType').value;
    const catFilter = document.getElementById('histCategory').value;
    const searchQuery = document.getElementById('histSearch').value.trim().toLowerCase();

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    return App.state.transactions.filter(tx => {
        const catName = (tx.category || '').trim() || 'Без категории';

        // Поиск по категории, комментарию и названию счёта
        if (searchQuery) {
            const matchCategory = catName.toLowerCase().includes(searchQuery);
            const matchComment = (tx.comment || '').toLowerCase().includes(searchQuery);

            // Ищем по названию счёта-источника
            const acc = App.state.accounts.find(a => a.id === tx.accountId);
            const accName = acc ? acc.name.toLowerCase() : '';
            const matchAccount = accName.includes(searchQuery);

            // Для переводов также ищем по названию счёта-получателя
            let matchToAccount = false;
            if (tx.type === 'transfer') {
                const toAcc = App.state.accounts.find(a => a.id === tx.toAccountId);
                const toAccName = toAcc ? toAcc.name.toLowerCase() : '';
                matchToAccount = toAccName.includes(searchQuery);
            }

            if (!matchCategory && !matchComment && !matchAccount && !matchToAccount) {
                return false;
            }
        }

        // Тип операции
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;

        // Категория
        if (catFilter !== 'all' && catName !== catFilter) return false;

        // Период
        const txDate = App.parseLocalDate(tx.date);
        if (period === 'current_month') {
            return txDate.getFullYear() === currentYear && txDate.getMonth() === currentMonth;
        }
        if (period === 'last_month') {
            const lastMonthDate = new Date(currentYear, currentMonth - 1, 1);
            return txDate.getFullYear() === lastMonthDate.getFullYear()
                && txDate.getMonth() === lastMonthDate.getMonth();
        }
        if (period === 'custom') {
            const fromVal = document.getElementById('histDateFrom').value;
            const toVal = document.getElementById('histDateTo').value;
            const fromDate = fromVal ? new Date(fromVal) : new Date(0);
            const toDate = toVal ? new Date(toVal) : new Date(8640000000000000);

            fromDate.setHours(0, 0, 0, 0);
            toDate.setHours(23, 59, 59, 999);

            return txDate >= fromDate && txDate <= toDate;
        }
        return true; // all
    });
}

/** Группировка операций в дерево: Год → Месяц → День.
 * Попутно считает сумму в рублях для каждого узла дерева
 * (переводы в суммы не входят).
 * @param {Array<Object>} txs — отсортированный массив операций
 * @returns {Object} дерево { [year]: { sum, months: { [month]: { sum, days: { [day]: { sum, txs } } } } } }
 */
App.groupTransactionsByDate = function groupTransactionsByDate(txs) {
    const tree = {};

    txs.forEach(tx => {
        const d = App.parseLocalDate(tx.date);
        const year = d.getFullYear().toString();
        const month = (d.getMonth() + 1).toString().padStart(2, '0');
        const day = tx.date; // YYYY-MM-DD

        if (!tree[year]) tree[year] = { sum: 0, months: {} };
        if (!tree[year].months[month]) tree[year].months[month] = { sum: 0, days: {} };
        if (!tree[year].months[month].days[day]) tree[year].months[month].days[day] = { sum: 0, txs: [] };

        // Сумма в рублях для заголовков (переводы не считаем)
        let rubAmount = 0;
        if (tx.type !== 'transfer') {
            const rawAmount = tx.type === 'income' ? tx.amount : -tx.amount;
            rubAmount = App.toRub(rawAmount, tx.currency);
        }

        tree[year].sum += rubAmount;
        tree[year].months[month].sum += rubAmount;
        tree[year].months[month].days[day].sum += rubAmount;
        tree[year].months[month].days[day].txs.push(tx);
    });

    return tree;
}

/** HTML для одной операции (расход/доход или перевод).
 * @param {Object} tx — объект операции
 * @returns {string}
 */
App.renderTxItem = function renderTxItem(tx) {
    const acc = App.state.accounts.find(a => a.id === tx.accountId);
    const accName = acc ? acc.name : 'Удалённый счёт';
    const symbol = App.CURRENCY_SYMBOLS[tx.currency] || '';

    // ─── Перевод ──────────────────────────────────────────────────────────
    if (tx.type === 'transfer') {
        const toAcc = App.state.accounts.find(a => a.id === tx.toAccountId);
        const toAccName = toAcc ? toAcc.name : 'Удалённый счёт';
        const toSymbol = App.CURRENCY_SYMBOLS[tx.toCurrency] || '';
        const amountStr = tx.currency === tx.toCurrency
            ? `${App.fmtNum(tx.amount)} ${symbol}`
            : `${App.fmtNum(tx.amount)} ${symbol} ➔ ${App.fmtNum(tx.toAmount)} ${toSymbol}`;

        return `
      <div class="tx-item tx-item--transfer">
        <div class="tx-info">
          <div class="tx-category">🔄 ${App.escapeHtml(tx.category)}</div>
          <div class="tx-meta">${App.escapeHtml(accName)} ➔ ${App.escapeHtml(toAccName)}</div>
          ${tx.comment ? `<div class="tx-comment">💬 ${App.escapeHtml(tx.comment)}</div>` : ''}
        </div>
        <div class="tx-amount tx-amount--transfer">${amountStr}</div>
        <div class="tx-actions">
          <button class="danger" type="button" onclick="App.deleteTransaction('${tx.id}')">✖</button>
        </div>
      </div>
    `;
    }

    // ─── Расход / доход ───────────────────────────────────────────────────
    return `
      <div class="tx-item ${tx.type}">
        <div class="tx-info">
          <div class="tx-category">${App.escapeHtml(tx.category || 'Без категории')}</div>
          <div class="tx-meta">${App.escapeHtml(accName)}</div>
          ${tx.comment ? `<div class="tx-comment">💬 ${App.escapeHtml(tx.comment)}</div>` : ''}
        </div>
        <div class="tx-amount ${tx.type}">
          ${tx.type === 'income' ? '+' : '−'}${App.fmtNum(tx.amount)} ${symbol}
        </div>
        <div class="tx-actions">
          <button class="secondary" type="button" onclick="App.openEditModal('${tx.id}')">✏️</button>
          <button class="danger" type="button" onclick="App.deleteTransaction('${tx.id}')">✖</button>
        </div>
      </div>
    `;
}

/** HTML для заголовка группы (год / месяц / день) с суммой.
 * @param {string} title — подпись группы
 * @param {number} sum — сумма в рублях
 * @param {string} level — 'year' | 'month' | 'day'
 * @returns {string}
 */
App.renderGroupHeader = function renderGroupHeader(title, sum, level) {
    const cls = sum >= 0 ? 'pos' : 'neg';
    const sign = sum > 0 ? '+' : '';
    return `
    <div class="tx-group-header ${level}" onclick="this.parentElement.classList.toggle('collapsed')">
      <div class="tx-group-title"><span class="tx-group-icon">▼</span> ${title}</div>
      <div><span class="tx-group-sum ${cls}">${sign}${App.fmtNum(sum)} ₽</span></div>
    </div>
  `;
}

/** Отрисовка истории операций: фильтрация → сортировка → группировка → HTML.
 * @returns {void}
 */
App.renderTransactions = function renderTransactions() {
    const list = document.getElementById('txHistory');

    if (App.state.transactions.length === 0) {
        list.innerHTML = '<div class="empty">Операций пока нет</div>';
        if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
        return;
    }

    // 1. Фильтруем
    const filtered = App.filterTransactions();

    // Если после фильтрации ничего нет
    if (filtered.length === 0) {
        list.innerHTML = '<div class="empty">По вашему запросу ничего не найдено</div>';
        if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
        return;
    }

    // 2. Сортируем от новых к старым
    const sorted = [...filtered].sort((a, b) => new Date(b.date) - new Date(a.date));

    // 3. Группируем данные: Год -> Месяц -> День
    const tree = App.groupTransactionsByDate(sorted);

    // 4. Генерируем HTML
    const monthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

    // Получаем сегодняшнюю дату для сравнения (в формате YYYY-MM-DD)
    const today = new Date();
    const todayStr = App.getLocalDateStr(today);

    let html = '';

    // 1. Получаем годы и сортируем их по убыванию (от новых к старым)
    const sortedYears = Object.keys(tree).sort((a, b) => b - a);

    for (const year of sortedYears) {
        // Год не текущий — сворачиваем
        const isYearCollapsed = year !== today.getFullYear().toString();

        html += `<div class="tx-group ${isYearCollapsed ? 'collapsed' : ''}">`;
        html += App.renderGroupHeader(year, tree[year].sum, 'year');
        html += `<div class="tx-group-content">`;

        // 2. Получаем месяцы для этого года и сортируем их по убыванию (12, 11, 10...)
        const sortedMonths = Object.keys(tree[year].months).sort((a, b) => b - a);

        for (const month of sortedMonths) {
            const monthName = monthNames[parseInt(month) - 1];
            // Месяц не текущий — сворачиваем
            const isMonthCollapsed = (year !== today.getFullYear().toString())
                || (month !== String(today.getMonth() + 1).padStart(2, '0'));

            html += `<div class="tx-group ${isMonthCollapsed ? 'collapsed' : ''}">`;
            html += App.renderGroupHeader(`${monthName} ${year}`, tree[year].months[month].sum, 'month');
            html += `<div class="tx-group-content">`;

            // 3. Получаем дни для этого месяца и сортируем их по убыванию (31, 30, ... 01)
            const sortedDays = Object.keys(tree[year].months[month].days).sort((a, b) => b.localeCompare(a));

            for (const day of sortedDays) {
                // Форматируем дату для красоты: ДД.ММ.ГГГГ
                const [y, m, d] = day.split('-');
                const dayStr = `${d}.${m}.${y}`;
                // День не сегодняшний — сворачиваем
                const isDayCollapsed = day !== todayStr;

                html += `<div class="tx-group ${isDayCollapsed ? 'collapsed' : ''}">`;
                html += App.renderGroupHeader(dayStr, tree[year].months[month].days[day].sum, 'day');
                html += `<div class="tx-group-content">`;

                // Сами операции
                tree[year].months[month].days[day].txs.forEach(tx => {
                    html += App.renderTxItem(tx);
                });

                html += `</div></div>`; // конец дня
            }
            html += `</div></div>`; // конец месяца
        }
        html += `</div></div>`; // конец года
    }

    list.innerHTML = html;
    if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
}
