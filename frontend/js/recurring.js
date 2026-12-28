/** Работа с регулярными операциями (автоплатежами) */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/**
 * Заполняет выпадающий список счетов в форме нового автоплатежа.
 * Если выбранный счёт ещё существует, сохраняет выбор.
 * @returns {void}
 */
App.renderRegularAccountSelect = function renderRegularAccountSelect() {
    const select = document.getElementById('regAccount');
    if (!select) return;
    const accounts = App.state.accounts;
    const currentVal = select.value;

    select.innerHTML = accounts.map(a => `<option value="${a.id}">${App.escapeHtml(a.name)} (${a.currency})</option>`).join('');
    if (currentVal && accounts.find(a => a.id === currentVal)) select.value = currentVal;
}

/**
 * Заполняет select и datalist категорий в форме нового автоплатежа.
 * @param {'expense'|'income'} type — тип автоплатежа
 * @returns {void}
 */
App.renderRegularCategorySelect = function renderRegularCategorySelect(type) {
    const selectEl = document.getElementById('regCategorySelect');
    const datalistEl = document.getElementById('regCategoriesDatalist');
    if (!selectEl || !datalistEl) return;

    const categories = App.getAllCategories(type === 'income' ? 'income' : 'expense');

    selectEl.innerHTML = `<option value="">— Выберите категорию —</option>` +
        categories.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');

    datalistEl.innerHTML = categories.map(c => `<option value="${App.escapeHtml(c)}">`).join('');
}

/**
 * Заполняет select и datalist категорий в модальном окне редактирования
 * автоплатежа.
 * @param {'expense'|'income'} type — тип автоплатежа
 * @returns {void}
 */
App.renderEditRegularCategorySelect = function renderEditRegularCategorySelect(type) {
    const selectEl = document.getElementById('editRegCategorySelect');
    const datalistEl = document.getElementById('editRegCategoriesDatalist');
    if (!selectEl || !datalistEl) return;

    const categories = App.getAllCategories(type === 'income' ? 'income' : 'expense');

    selectEl.innerHTML = `<option value="">— Выберите категорию —</option>` +
        categories.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');

    datalistEl.innerHTML = categories.map(c => `<option value="${App.escapeHtml(c)}">`).join('');
}

/**
 * Открывает модальное окно редактирования автоплатежа и заполняет
 * его полями выбранного автоплатежа.
 * @param {string} id — id автоплатежа
 * @returns {void}
 */
App.openEditRegularModal = function openEditRegularModal(id) {
    const reg = App.state.regulars.find(r => r.id === id);
    if (!reg) return;

    App.ui.currentEditRegularId = id;

    // Заполняем поля
    document.getElementById('editRegTitle').value = reg.title;
    document.getElementById('editRegType').value = reg.type;
    document.getElementById('editRegAmount').value = reg.amount;
    document.getElementById('editRegCurrency').value = reg.currency;
    document.getElementById('editRegPeriod').value = reg.period;

    // Категории
    App.renderEditRegularCategorySelect(reg.type);
    const catInList = App.getAllCategories(reg.type).includes(reg.category);
    document.getElementById('editRegCategorySelect').value = catInList ? reg.category : '';
    document.getElementById('editRegCategory').value = catInList ? '' : (reg.category || '');

    // Счета
    const accSelect = document.getElementById('editRegAccount');
    accSelect.innerHTML = App.state.accounts.map(a => `<option value="${a.id}">${App.escapeHtml(a.name)} (${a.currency})</option>`).join('');
    accSelect.value = reg.accountId;

    // Период
    const dayInput = document.getElementById('editRegDay');
    const intervalInput = document.getElementById('editRegInterval');

    if (reg.period === 'monthly') {
        dayInput.value = reg.day || 1;
        dayInput.style.display = 'block';
        intervalInput.style.display = 'none';
    } else if (reg.period === 'yearly') {
        dayInput.value = reg.day || 1;
        dayInput.style.display = 'block';
        intervalInput.value = (reg.month != null ? reg.month + 1 : 1);
        intervalInput.style.display = 'block';
        intervalInput.placeholder = 'Месяц (1-12)';
    } else if (reg.period === 'custom') {
        dayInput.style.display = 'none';
        intervalInput.value = reg.intervalDays || 14;
        intervalInput.style.display = 'block';
        intervalInput.placeholder = 'Дней';
    } else {
        dayInput.style.display = 'none';
        intervalInput.style.display = 'none';
    }

    document.getElementById('editRegularModal').classList.add('active');
}

/**
 * Отрисовывает список автоплатежей на вкладке «Автоплатежи».
 * @returns {void}
 */
App.renderRegulars = function renderRegulars() {
    const list = document.getElementById('regularList');
    if (!list) return;

    if (App.state.regulars.length === 0) {
        list.innerHTML = '<div class="empty">Нет регулярных операций</div>';
        if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
        return;
    }

    list.innerHTML = App.state.regulars.map(r => {
        const acc = App.state.accounts.find(a => a.id === r.accountId);
        const accName = acc ? acc.name : 'Удалённый счёт';
        const icon = r.type === 'expense' ? '🔴' : '🟢';
        const sign = r.type === 'expense' ? '−' : '+';

        let periodText = '';
        if (r.period === 'monthly') periodText = `Каждый месяц ${r.day}-го числа`;
        else if (r.period === 'yearly') periodText = `Каждый год ${r.day} ${App.getMonthName(r.month || 0)}`;
        else if (r.period === 'weekly') periodText = `Каждую неделю`;
        else if (r.period === 'custom') periodText = `Каждые ${r.intervalDays} дней`;
        else periodText = `Каждый день`;

        return `
      <div class="regular-item">
        <div class="regular-main">
          <div class="regular-title">🔄 ${App.escapeHtml(r.title)}</div>
          <div class="regular-meta">
            ${periodText} • ${icon} ${App.escapeHtml(accName)} • ${App.escapeHtml(r.category || '')}
          </div>
          <div class="regular-amount ${r.type === 'expense' ? 'expense' : 'income'}">
            ${sign}${App.fmtNum(r.amount)} ${App.CURRENCY_SYMBOLS[r.currency]}
          </div>
        </div>
        <div class="regular-actions">
          <button class="secondary" type="button" onclick="App.openEditRegularModal('${r.id}')">✏️</button>
          <button class="danger" type="button" onclick="App.deleteRegular('${r.id}')">✖</button>
        </div>
      </div>
    `;
    }).join('');
    if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
}


/* ───────────────────────────────────────── CRUD функции ───────────────────────────────────────── */
/**
 * Удаляет автоплатёж из базы и локального состояния.
 * @param {string} id — id автоплатежа
 * @returns {Promise<void>}
 */
App.deleteRegular = async function deleteRegular(id) {
    if (!confirm('Удалить регулярную операцию?')) return;

    await App.deleteRegularApi(id); 
    App.state.regulars = App.state.regulars.filter(r => r.id !== id);

    App.renderRegulars();
}

/**
 * Добавляет новый автоплатёж: читает форму, валидирует, сохраняет
 * в базу и обновляет список.
 * @returns {Promise<void>}
 */
App.addRegular = async function addRegular() {
    const title = document.getElementById('regTitle').value.trim();
    const type = document.getElementById('regType').value;
    const accountId = document.getElementById('regAccount').value;
    const amount = parseFloat(document.getElementById('regAmount').value);
    const currency = document.getElementById('regCurrency').value;
    const period = document.getElementById('regPeriod').value;
    const day = parseInt(document.getElementById('regDay').value);
    const interval = parseInt(document.getElementById('regInterval').value);
    const errorEl = document.getElementById('regError');

    const catSelectVal = document.getElementById('regCategorySelect').value;
    const catInputVal = document.getElementById('regCategory').value.trim();
    const category = catInputVal || catSelectVal || 'Подписки';

    if (!title) { errorEl.textContent = 'Введите название'; return; }
    if (!accountId) { errorEl.textContent = 'Добавьте хотя бы один счёт'; return; }
    if (isNaN(amount) || amount <= 0) { errorEl.textContent = 'Введите корректную сумму'; return; }
    if ((period === 'monthly' || period === 'yearly') && (isNaN(day) || day < 1 || day > 31)) { errorEl.textContent = 'Введите день от 1 до 31'; return; }
    if (period === 'custom' && (isNaN(interval) || interval < 1)) { errorEl.textContent = 'Введите интервал в днях (минимум 1)'; return; }

    let month = null;
    if (period === 'yearly') {
        const m = parseInt(document.getElementById('regInterval').value);
        if (isNaN(m) || m < 1 || m > 12) {
            errorEl.textContent = 'Введите месяц от 1 до 12';
            return;
        }
        month = m - 1; // в данных месяц хранится с нуля, как в Date
    }

    const reg = {
        title,
        type,
        accountId,
        amount,
        currency,
        period,
        day: (period === 'monthly' || period === 'yearly') ? day : null,
        intervalDays: (period === 'custom') ? interval : null,
        month: month,
        category,
        lastTriggered: ''
    };

    try {
        await App.saveRegular(reg);  // устанавливает reg.id
    } catch (error) {
        errorEl.textContent = error.message || 'Не удалось сохранить автоплатёж';
        return;
    }
    App.state.regulars.push(reg);

    App.renderRegulars();
    App.rememberCustomCategory(type, category);
    App.renderRegularCategorySelect(type);

    document.getElementById('regTitle').value = '';
    document.getElementById('regAmount').value = '';
    document.getElementById('regCategory').value = '';
    document.getElementById('regCategorySelect').value = '';
    errorEl.textContent = '';
}

/**
 * Показывает модальное окно-напоминание о наступившем автоплатеже.
 * @param {Object} reg — автоплатёж, который нужно подтвердить
 * @returns {void}
 */
App.showRegularPrompt = function showRegularPrompt(reg) {
    App.ui.currentPromptRegular = reg;
    const acc = App.state.accounts.find(a => a.id === reg.accountId);
    const accName = acc ? acc.name : 'Удалённый счёт';
    const sign = reg.type === 'expense' ? '−' : '+';

    const body = document.getElementById('regularPromptBody');
    body.innerHTML = `
    <p>Наступила дата для операции:</p>
    <div class="regular-prompt-card">
      <div class="regular-prompt-title">🔄 ${App.escapeHtml(reg.title)}</div>
      <div class="regular-prompt-meta">${App.escapeHtml(accName)} • ${App.escapeHtml(reg.category || '')}</div>
      <div class="regular-prompt-amount ${reg.type === 'expense' ? 'expense' : 'income'}">
        ${sign}${App.fmtNum(reg.amount)} ${App.CURRENCY_SYMBOLS[reg.currency]}
      </div>
    </div>
    <p class="regular-prompt-hint">Добавить эту операцию в историю?</p>
  `;

    document.getElementById('regularPromptModal').classList.add('active');
}

/**
 * Проверяет все автоплатежи и показывает первый, который должен
 * сработать сегодня. Результат не сохраняется, пока пользователь
 * не подтвердит или не пропустит платёж.
 * @returns {void}
 */
App.checkRegulars = function checkRegulars() {
    const today = new Date();
    const todayStr = App.getLocalDateStr(today);

    const pending = [];

    App.state.regulars.forEach(r => {
        if (r.lastTriggered === todayStr) return; // Уже обработали сегодня

        let shouldTrigger = false;
        const currentDay = today.getDate();
        const currentMonth = today.getMonth();

        if (r.period === 'monthly') {
            const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
            if (currentDay === r.day || (r.day > lastDayOfMonth && currentDay === lastDayOfMonth)) {
                shouldTrigger = true;
            }
        } else if (r.period === 'yearly') {
            // Если совпал день и месяц (или последний день месяца, если в месяце меньше дней)
            const lastDayOfMonth = new Date(today.getFullYear(), currentMonth + 1, 0).getDate();
            const targetMonth = r.month ?? 0; // Если месяц не задан, считаем январь

            if (currentMonth === targetMonth) {
                if (currentDay === r.day || (r.day > lastDayOfMonth && currentDay === lastDayOfMonth)) {
                    shouldTrigger = true;
                }
            }
        } else if (r.period === 'weekly') {
            if (today.getDay() === 1) shouldTrigger = true; // Понедельник
        } else if (r.period === 'daily') {
            shouldTrigger = true;
        } else if (r.period === 'custom') {
            // Проверяем, прошло ли N дней с последнего срабатывания (или с создания)
            if (!r.lastTriggered) {
                shouldTrigger = true; // Сразу срабатывает при создании
            } else {
                const lastDate = App.parseLocalDate(r.lastTriggered);
                const todayDate = App.parseLocalDate(todayStr);
                const diffDays = Math.round((todayDate - lastDate) / (1000 * 60 * 60 * 24));
                if (diffDays >= r.intervalDays) {
                    shouldTrigger = true;
                }
            }
        }

        if (shouldTrigger) {
            pending.push(r);
        }
    });

    if (pending.length > 0) {
        App.showRegularPrompt(pending[0]); // Показываем первый
    }
}

/**
 * Закрывает окно-напоминание без сохранения.
 * @returns {void}
 */
App.closeRegularPrompt = function closeRegularPrompt() {
    document.getElementById('regularPromptModal').classList.remove('active');
    App.ui.currentPromptRegular = null;
}

/**
 * Подтверждает автоплатёж: создаёт операцию, меняет баланс счёта
 * и запоминает дату срабатывания.
 * @returns {Promise<void>}
 */
App.confirmRegular = async function confirmRegular() {
    if (!App.ui.currentPromptRegular) return;
    const reg = App.ui.currentPromptRegular;
    const todayStr = App.getLocalDateStr(new Date());

    const acc = App.state.accounts.find(a => a.id === reg.accountId);
    if (acc) {
        if (reg.type === 'expense') acc.balance -= reg.amount;
        else acc.balance += reg.amount;

        const tx = {
            accountId: reg.accountId,
            type: reg.type,
            amount: reg.amount,
            category: reg.category,
            date: todayStr,
            currency: acc.currency,
            comment: 'Регулярная операция: ' + reg.title
        };

        const { id } = await App.apiRequest('/api/transactions', 'POST', tx);
        App.state.transactions.push({ ...tx, id });

        reg.lastTriggered = todayStr;

        await App.saveAccount(acc);
        await App.saveRegular(reg);

        App.renderSummary();
        App.renderAccounts();
        App.renderTransactions();
        App.renderStats();
        App.renderBudgets();
        App.renderHistoryCategoryFilter();
        App.renderRegulars();
    }

    App.closeRegularPrompt();
}

/**
 * Пропускает автоплатёж на сегодня: запоминает дату, чтобы не
 * спрашивать о нём повторно в течение дня.
 * @returns {Promise<void>}
 */
App.skipRegular = async function skipRegular() {
    if (!App.ui.currentPromptRegular) return;

    App.ui.currentPromptRegular.lastTriggered = App.getLocalDateStr(new Date());
    await App.saveRegular(App.ui.currentPromptRegular);

    App.closeRegularPrompt();
}

// ─── Модальное окно редактирования автоплатежа ─────────────────────────────
/** Закрывает окно редактирования автоплатежа. @returns {void} */
App.closeEditRegularModal = function closeEditRegularModal() {
    document.getElementById('editRegularModal').classList.remove('active');
    App.ui.currentEditRegularId = null;
}

/**
 * Сохраняет изменения автоплатежа в локальном состоянии и в базе.
 * @returns {Promise<void>}
 */
App.saveEditRegularModal = async function saveEditRegularModal() {
    if (!App.ui.currentEditRegularId) return;

    const title = document.getElementById('editRegTitle').value.trim();
    const type = document.getElementById('editRegType').value;
    const accountId = document.getElementById('editRegAccount').value;
    const amount = parseFloat(document.getElementById('editRegAmount').value);
    const currency = document.getElementById('editRegCurrency').value;
    const period = document.getElementById('editRegPeriod').value;
    const day = parseInt(document.getElementById('editRegDay').value);
    const interval = parseInt(document.getElementById('editRegInterval').value);

    const catSelectVal = document.getElementById('editRegCategorySelect').value;
    const catInputVal = document.getElementById('editRegCategory').value.trim();
    const category = catInputVal || catSelectVal || 'Подписки';

    if (!title) { alert('Введите название'); return; }
    if (isNaN(amount) || amount <= 0) { alert('Введите корректную сумму'); return; }
    if ((period === 'monthly' || period === 'yearly') && (isNaN(day) || day < 1 || day > 31)) { alert('Введите день от 1 до 31'); return; }
    if (period === 'custom' && (isNaN(interval) || interval < 1)) { alert('Введите интервал в днях'); return; }

    let month = null;
    if (period === 'yearly') {
        const m = parseInt(document.getElementById('editRegInterval').value);
        if (isNaN(m) || m < 1 || m > 12) {
            alert('Введите месяц от 1 до 12');
            return;
        }
        month = m - 1;
    }

    const reg = App.state.regulars.find(r => r.id === App.ui.currentEditRegularId);
    if (reg) {
        reg.title = title;
        reg.type = type;
        reg.accountId = accountId;
        reg.amount = amount;
        reg.currency = currency;
        reg.period = period;
        reg.day = (period === 'monthly' || period === 'yearly') ? day : null;
        reg.intervalDays = (period === 'custom') ? interval : null;
        reg.month = month;
        reg.category = category;

        await App.saveRegular(reg);

        App.renderRegulars();
        App.renderRegularCategorySelect(type);
        App.closeEditRegularModal();
    }
}
