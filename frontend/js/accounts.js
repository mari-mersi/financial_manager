/** Работа со счетами */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/* ───────────────────────────────────────── CRUD функции ───────────────────────────────────────── */
/** Добавление нового счёта.
 * Читает значения из формы, валидирует, создаёт объект счёта,
 * кладёт в App.state.accounts, сохраняет и перерисовывает интерфейс.
 * @returns {void}
 */
App.addAccount = async function addAccount() {
    const name = document.getElementById('accName').value.trim();
    const type = document.getElementById('accType').value;
    const currency = document.getElementById('accCurrency').value;
    const balanceStr = document.getElementById('accBalance').value;
    const note = document.getElementById('accNote').value.trim();
    const errorEl = document.getElementById('error');

    // Валидация
    if (!name) { errorEl.textContent = 'Введите название счёта'; return; }
    const balance = parseFloat(balanceStr);
    if (isNaN(balance)) { errorEl.textContent = 'Введите корректный баланс'; return; }

    const newAcc = { name, type, currency, balance, note };
    try {
        await App.saveAccount(newAcc);  // если id нет → POST, id присвоится
    } catch (error) {
        errorEl.textContent = error.message || 'Не удалось сохранить счёт';
        return;
    }
    App.state.accounts.push(newAcc);

    App.renderSummary();
    App.renderAccounts();
    App.renderAccountSelect();
    App.renderRegularAccountSelect();

    // Очищаем форму
    document.getElementById('accName').value = '';
    document.getElementById('accBalance').value = '';
    document.getElementById('accNote').value = '';
    errorEl.textContent = '';
    document.getElementById('accName').focus();
}

/** Удаление счёта по id.
 * После удаления перерисовываем сводку, список счетов и селекты.
 * @param {string} id — id счёта
 * @returns {void}
 */
App.deleteAccount = async function deleteAccount(id) {
    if (!confirm('Удалить этот счёт? Все операции по нему тоже будут удалены.')) return;

    // Удаляем транзакции этого счёта
    const txsToDelete = App.state.transactions.filter(t => t.accountId === id || t.toAccountId === id);
    for (const tx of txsToDelete) {
        await App.deleteTransactionApi(tx.id);
    }
    App.state.transactions = App.state.transactions.filter(t => t.accountId !== id && t.toAccountId !== id);

    // Удаляем автоплатежи, привязанные к этому счёту
    const regsToDelete = App.state.regulars.filter(r => r.accountId === id);
    for (const reg of regsToDelete) {
        await App.deleteRegularApi(reg.id);
    }
    App.state.regulars = App.state.regulars.filter(r => r.accountId !== id);

    await App.deleteAccountApi(id);
    App.state.accounts = App.state.accounts.filter(a => a.id !== id);

    App.renderSummary();
    App.renderAccounts();
    App.renderTransactions();
    App.renderAccountSelect();
    App.renderRegularAccountSelect();
    App.renderRegulars();
    App.renderStats();
    App.renderBudgets();
    App.renderHistoryCategoryFilter();
}

/** Редактирование баланса счёта.
 * Использует prompt() — простой способ без отдельной модалки.
 * @param {string} id — id счёта
 * @returns {void}
 */
App.editAccount = async function editAccount(id) {
    const acc = App.state.accounts.find(a => a.id === id);
    if (!acc) return;

    const newBalance = prompt(`Новый баланс для "${acc.name}" (${acc.currency}):`, acc.balance);
    if (newBalance === null) return; // пользователь нажал «Отмена»

    const val = parseFloat(newBalance);
    if (isNaN(val)) { alert('Некорректное число'); return; }

    acc.balance = val;
    await App.saveAccount(acc);   // PUT /api/accounts/:id
    App.renderSummary();
    App.renderAccounts();
}

/** Открытие модального окна редактирования счёта.
 * Заполняет поля модалки данными выбранного счёта.
 * @param {string} id — id счёта
 * @returns {void}
 */
App.openEditAccountModal = function openEditAccountModal(id) {
    const acc = App.state.accounts.find(a => a.id === id);
    if (!acc) return;

    App.ui.currentEditAccountId = id;

    document.getElementById('editAccName').value = acc.name || '';
    document.getElementById('editAccType').value = acc.type || 'cash';
    document.getElementById('editAccCurrency').value = acc.currency || 'RUB';
    document.getElementById('editAccBalance').value = acc.balance;
    document.getElementById('editAccNote').value = acc.note || '';

    document.getElementById('editAccountModal').classList.add('active');
}

/** Закрытие модального окна редактирования счёта.
 * @returns {void}
 */
App.closeEditAccountModal = function closeEditAccountModal() {
    document.getElementById('editAccountModal').classList.remove('active');
    App.ui.currentEditAccountId = null;
}

/** Сохранение изменений счёта.
 * Валидирует поля, обновляет объект счёта, сохраняет на сервере
 * и перерисовывает зависимые части интерфейса.
 * @returns {void}
 */
App.saveEditAccountModal = async function saveEditAccountModal() {
    if (!App.ui.currentEditAccountId) return;

    const acc = App.state.accounts.find(a => a.id === App.ui.currentEditAccountId);
    if (!acc) { App.closeEditAccountModal(); return; }

    const newName = document.getElementById('editAccName').value.trim();
    const newType = document.getElementById('editAccType').value;
    const newCurrency = document.getElementById('editAccCurrency').value;
    const newBalance = parseFloat(document.getElementById('editAccBalance').value);
    const newNote = document.getElementById('editAccNote').value.trim();

    if (!newName) { alert('Введите название счёта'); return; }
    if (isNaN(newBalance)) { alert('Введите корректный баланс'); return; }

    acc.name = newName;
    acc.type = newType;
    acc.currency = newCurrency;
    acc.balance = newBalance;
    acc.note = newNote;

    await App.saveAccount(acc);   // PUT /api/accounts/:id

    App.renderSummary();
    App.renderAccounts();
    App.renderAccountSelect();
    App.renderRegularAccountSelect();
    App.renderTransactions();     // чтобы обновились названия счетов в истории
    App.renderRegulars();

    App.closeEditAccountModal();
}

/* ───────────────────────────────────────── Отрисовка счетов ───────────────────────────────────────── */
/** Фильтрация счетов по текущим фильтрам (тип + валюта).
 * @returns {Array<Object>} отфильтрованный массив счетов
 */
App.getFilteredAccounts = function getFilteredAccounts() {
    return App.state.accounts.filter(a => {
        if (App.ui.filterType !== 'all' && a.type !== App.ui.filterType) return false;
        if (App.ui.filterCur !== 'all' && a.currency !== App.ui.filterCur) return false;
        return true;
    });
}

/** Открывает выпадающее меню действий для строки счёта.
 * Меню позиционируется рядом с кнопкой «⋮» и не обрезается
 * прокручиваемой таблицей, потому что находится вне её потока.
 * @param {HTMLElement} button — кнопка «⋮», рядом с которой открыть меню
 * @param {string} id — id счёта
 * @returns {void}
 */
App.openAccountMenu = function openAccountMenu(button, id) {
    const menu = document.getElementById('accountActionMenu');
    if (!menu || !button) return;

    App.ui.currentAccountMenuId = id;
    document.querySelectorAll('.row-menu-btn.is-open').forEach(b => b.classList.remove('is-open'));
    button.classList.add('is-open');

    menu.hidden = false;
    const rect = button.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 170;
    const menuHeight = menu.offsetHeight || 80;
    const left = Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12);
    let top = rect.bottom + 6;

    if (top + menuHeight > window.innerHeight - 12) {
        top = Math.max(12, rect.top - menuHeight - 6);
    }

    menu.style.left = `${Math.max(12, left)}px`;
    menu.style.top = `${top}px`;
}

/** Закрывает выпадающее меню действий со счётом.
 * @returns {void}
 */
App.closeAccountMenu = function closeAccountMenu() {
    const menu = document.getElementById('accountActionMenu');
    if (menu) menu.hidden = true;
    document.querySelectorAll('.row-menu-btn.is-open').forEach(b => b.classList.remove('is-open'));
    App.ui.currentAccountMenuId = null;
}

/** HTML для одной строки таблицы счетов.
 * Левая колонка — цветной бейдж типа счёта, справа — тёмная строка
 * с названием, суммой и кнопкой меню «⋮».
 * @param {Object} a — объект счёта
 * @returns {string} HTML-строка
 */
App.renderAccountCard = function renderAccountCard(a) {
    const amount = `${a.type === 'credit' ? '−' : ''}${App.fmtMoney(a.balance, a.currency)}`;
    const noteAttr = a.note ? ` title="${App.escapeHtml(a.note)}"` : '';

    return `
    <div class="account-row ${a.type}">
      <div class="account-type-cell">
        <span class="type-chip ${a.type}">${App.TYPE_LABELS[a.type] || a.type}</span>
      </div>
      <div class="account-main">
        <div class="account-name"${noteAttr}>${App.escapeHtml(a.name)}</div>
        <div class="account-balance">${amount}</div>
        <button class="row-menu-btn" type="button" aria-label="Действия со счётом" title="Действия"
          data-account-id="${App.escapeHtml(a.id)}"
          onclick="App.openAccountMenu(this, this.dataset.accountId)">
          <svg viewBox="0 0 6 20" width="5" height="20" aria-hidden="true" fill="currentColor">
            <circle cx="3" cy="3" r="2.2"></circle>
            <circle cx="3" cy="10" r="2.2"></circle>
            <circle cx="3" cy="17" r="2.2"></circle>
          </svg>
        </button>
      </div>
    </div>
  `;
}

/** Отрисовка списка счетов на вкладке «Мои счета».
 * Применяет фильтры и либо показывает пустое состояние, либо карточки.
 * @returns {void} 
 */
App.renderAccounts = function renderAccounts() {
    App.closeAccountMenu();
    const list = document.getElementById('accountsList');
    const filtered = App.getFilteredAccounts();

    if (filtered.length === 0) {
        list.innerHTML = '<div class="empty">Пока нет счетов. Добавьте первый счёт.</div>';
        if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
        return;
    }

    list.innerHTML = filtered.map(App.renderAccountCard).join('');
    if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
}


/* ───────────────────────────────────────── Заполнение выпадающих списков счетов ───────────────────────────────────────── */
/** Заполнение одного <select> списком счетов.
 * Сохраняет текущее выбранное значение, если оно ещё существует.
 * @param {HTMLSelectElement} select — целевой select
 * @returns {void}
 */
App.fillAccountSelect = function fillAccountSelect(select) {
    const accounts = App.state.accounts;
    const currentVal = select.value;

    select.innerHTML = accounts
        .map(a => `<option value="${a.id}">${App.escapeHtml(a.name)} (${a.currency})</option>`)
        .join('');

    // Восстанавливаем выбор, если такой счёт ещё есть
    if (currentVal && accounts.find(a => a.id === currentVal)) {
        select.value = currentVal;
    }
}

/** Заполнение всех выпадающих списков счетов в форме новой операции:
 *   — txAccount       (для расхода/дохода)
 *   — txFromAccount   (для перевода — откуда)
 *   — txToAccount     (для перевода — куда)
 * @returns {void}
 */
App.renderAccountSelect = function renderAccountSelect() {
    App.fillAccountSelect(document.getElementById('txAccount'));
    App.fillAccountSelect(document.getElementById('txFromAccount'));
    App.fillAccountSelect(document.getElementById('txToAccount'));
}
