/** Работа с бюджетами (лимитами) */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Заполнение списка категорий в форме добавления бюджета.
 * Исключаются категории, на которые бюджет уже создан.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.renderBudgetCategorySelect = function renderBudgetCategorySelect() {
    const select = document.getElementById('budgetCategory');
    if (!select) return;

    const categories = App.getAllCategories('expense');
    const existingBudgets = App.state.budgets.map(b => b.category);
    const availableCategories = categories.filter(c => !existingBudgets.includes(c));

    if (availableCategories.length === 0) {
        select.innerHTML = '<option value="">Все категории заняты</option>';
    } else {
        select.innerHTML = availableCategories.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');
    }
}

/**
 * Подсчёт потраченных сумм за текущий месяц по категориям (в рублях).
 * @returns {Object} { [category]: суммаВРублях }
 */
App.calculateSpentByCategoryRub = function calculateSpentByCategoryRub() {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const spent = {};

    App.state.transactions.forEach(tx => {
        if (tx.type !== 'expense') return;

        const txDate = App.parseLocalDate(tx.date);
        if (txDate.getFullYear() !== currentYear || txDate.getMonth() !== currentMonth) return;

        const amountRub = App.toRub(tx.amount, tx.currency);
        const cat = (tx.category || '').trim() || 'Без категории';

        if (!spent[cat]) spent[cat] = 0;
        spent[cat] += amountRub;
    });

    return spent;
}

/**
 * HTML для одной карточки бюджета с прогресс-баром.
 * @param {Object} b — объект бюджета {category, limit, currency}
 * @param {Object} spentByCategoryRub — потрачено по категориям в рублях
 * @returns {string}
 */
App.renderBudgetCard = function renderBudgetCard(b, spentByCategoryRub) {
    const bCur = b.currency || 'RUB';
    const limitRub = App.toRub(b.limit, bCur);
    const spentRub = spentByCategoryRub[b.category] || 0;

    const percent = limitRub > 0 ? Math.min((spentRub / limitRub) * 100, 100) : 0;
    const isOver = spentRub > limitRub;

    let barClass = 'safe';
    if (isOver) barClass = 'over';
    else if (percent >= 80) barClass = 'warning';

    // Лимит в трёх валютах
    const valRub = limitRub;
    const valUsd = limitRub / App.state.rates.USD;
    const valVnd = (limitRub / App.state.rates.VND) * 1000;

    // Потраченное — в валюте бюджета
    let spentDisplay = spentRub;
    if (bCur === 'USD') spentDisplay = spentRub / App.state.rates.USD;
    else if (bCur === 'VND') spentDisplay = (spentRub / App.state.rates.VND) * 1000;

    return `
    <div class="budget-item">
      <div class="budget-header">
        <div class="budget-title">🎯 ${App.escapeHtml(b.category)}</div>
        <div class="budget-actions">
          <button class="secondary" data-category="${App.escapeHtml(b.category)}"
            onclick="App.openEditBudget(this.dataset.category)" title="Редактировать">✏️</button>
          <button data-category="${App.escapeHtml(b.category)}"
            onclick="App.deleteBudget(this.dataset.category)" title="Удалить">🗑</button>
        </div>
      </div>
      
      <div class="budget-values">
        <div style="margin-bottom: 4px;">
          Потрачено: <span class="spent ${isOver ? 'over' : ''}">${App.fmtNum(spentDisplay)} ${App.CURRENCY_SYMBOLS[bCur]}</span> 
          из ${App.fmtNum(b.limit)} ${App.CURRENCY_SYMBOLS[bCur]}
          ${isOver ? ' <span style="color:#c62828; font-size:12px;">(Превышен!)</span>' : ''}
        </div>
        <div style="font-size: 11px; color: #888;">
          ≈ ${App.fmtNum(valRub)} ₽ / ${App.fmtNum(valUsd)} $ / ${App.fmtNum(valVnd)} ₫
        </div>
      </div>

      <div class="budget-bar-bg" style="margin-top: 8px;">
        <div class="budget-bar-fill ${barClass}" style="width: ${percent}%;"></div>
      </div>
    </div>
  `;
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Отрисовка списка бюджетов с прогресс-барами.
 *
 * Считает потраченное за текущий месяц по каждой категории (в рублях),
 * затем переводит в валюту бюджета для отображения.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.renderBudgets = function renderBudgets() {
    const list = document.getElementById('budgetsList');
    if (!list) return;

    // 1. Общая сумма всех лимитов в рублях
    let totalLimitRub = 0;
    App.state.budgets.forEach(b => {
        const cur = b.currency || 'RUB';
        totalLimitRub += App.toRub(b.limit, cur);
    });

    // 2. Шапка с общей суммой
    const totalRubEl = document.getElementById('budgetTotalRub');
    const totalOtherEl = document.getElementById('budgetTotalOther');

    if (totalRubEl && totalOtherEl) {
        totalRubEl.textContent = `${App.fmtNum(totalLimitRub)} ₽`;

        // Считаем эквивалент в USD и VND для наглядности
        const totalUsd = totalLimitRub / App.state.rates.USD;
        const totalVnd = (totalLimitRub / App.state.rates.VND) * 1000;

        totalOtherEl.textContent = `≈ ${App.fmtNum(totalUsd)} $ / ${App.fmtNum(totalVnd)} ₫`;
    }

    // 3. Нет бюджетов — показываем заглушку
    if (App.state.budgets.length === 0) {
        list.innerHTML = '<div class="empty" style="padding:10px; font-size:13px;">Бюджеты пока не заданы</div>';
        if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
        return;
    }

    // 4. Потрачено по категориям за текущий месяц
    const spentByCategoryRub = App.calculateSpentByCategoryRub();

    // 5. Рисуем каждый бюджет
    list.innerHTML = App.state.budgets
        .map(b => App.renderBudgetCard(b, spentByCategoryRub))
        .join('');
    if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Добавление нового бюджета (лимита на категорию).
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.addBudget = async function addBudget() {
    const category = document.getElementById('budgetCategory').value;
    const limitVal = document.getElementById('budgetLimit').value;
    const currency = document.getElementById('budgetCurrency').value;
    const errorEl = document.getElementById('budgetError');

    if (!category) { errorEl.textContent = 'Выберите категорию'; return; }

    const limit = parseFloat(limitVal);
    if (isNaN(limit) || limit <= 0) { errorEl.textContent = 'Введите корректный лимит'; return; }

    if (App.state.budgets.find(b => b.category === category)) {
        errorEl.textContent = 'Бюджет для этой категории уже существует';
        return;
    }

    const budget = { category, limit, currency };
    try {
        await App.saveBudget(budget);  // POST /api/budgets
    } catch (error) {
        errorEl.textContent = error.message || 'Не удалось сохранить бюджет';
        return;
    }
    App.state.budgets.push(budget);

    App.renderBudgets();
    App.renderBudgetCategorySelect();

    document.getElementById('budgetLimit').value = '';
    errorEl.textContent = '';
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Открытие модального окна редактирования бюджета.
 * Заполняет select категориями, доступными для этого бюджета
 * (исключая те, на которые уже есть другие бюджеты).
 * @param {string} category — текущая категория бюджета
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.openEditBudget = function openEditBudget(category) {
    const budget = App.state.budgets.find(b => b.category === category);
    if (!budget) return;

    App.ui.currentEditBudgetCategory = category;

    // Все категории + текущая (на случай, если её нет в списке)
    const allCats = App.getAllCategories('expense');
    if (!allCats.includes(category)) allCats.push(category);

    // Убираем категории, занятые другими бюджетами
    const otherBudgets = App.state.budgets
        .filter(b => b.category !== category)
        .map(b => b.category);
    const availableCats = allCats.filter(c => !otherBudgets.includes(c));

    const selectEl = document.getElementById('editBudgetCategory');
    selectEl.innerHTML = availableCats
        .map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`)
        .join('');
    selectEl.value = category;

    // Заполняем сумму и валюту
    document.getElementById('editBudgetLimit').value = budget.limit;
    document.getElementById('editBudgetCurrency').value = budget.currency || 'RUB';

    document.getElementById('editBudgetModal').classList.add('active');
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Закрытие модального окна редактирования бюджета.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.closeEditBudgetModal = function closeEditBudgetModal() {
    document.getElementById('editBudgetModal').classList.remove('active');
    App.ui.currentEditBudgetCategory = null;
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Сохранение изменений отредактированного бюджета.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.saveEditBudgetModal = async function saveEditBudgetModal() {
    if (!App.ui.currentEditBudgetCategory) return;

    const newCategory = document.getElementById('editBudgetCategory').value;
    const newLimit = parseFloat(document.getElementById('editBudgetLimit').value);
    const newCurrency = document.getElementById('editBudgetCurrency').value;

    if (isNaN(newLimit) || newLimit <= 0) {
        alert('Введите корректный лимит');
        return;
    }

    const oldCategory = App.ui.currentEditBudgetCategory;
    const budget = App.state.budgets.find(b => b.category === oldCategory);
    if (budget) {
        budget.category = newCategory;
        budget.limit = newLimit;
        budget.currency = newCurrency;

        await App.saveBudget(budget, oldCategory);

        App.renderBudgets();
        App.renderBudgetCategorySelect();
        App.closeEditBudgetModal();
    }
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Удаление бюджета по категории.
 * @param {string} category — категория бюджета
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.deleteBudget = async function deleteBudget(category) {
    if (!confirm(`Удалить бюджет для категории "${category}"?`)) return;

    await App.deleteBudgetApi(category);
    App.state.budgets = App.state.budgets.filter(b => b.category !== category);

    App.renderBudgets();
    App.renderBudgetCategorySelect();
}
