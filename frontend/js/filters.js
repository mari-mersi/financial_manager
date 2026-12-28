/** Фильтры */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Инициализация фильтров на вкладке «Мои счета»:
 *   — фильтр по типу счёта (#filters);
 *   — фильтр по валюте (#currencyFilters).
 *
 * Выбранное значение пишется в App.ui.filterType / App.ui.filterCur,
 * затем вызывается App.renderAccounts().
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.setupFilters = function setupFilters() {
    document.querySelectorAll('#filters button').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#filters button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            App.ui.filterType = btn.dataset.filter;
            App.renderAccounts();
        });
    });

    document.querySelectorAll('#currencyFilters button').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#currencyFilters button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            App.ui.filterCur = btn.dataset.cur;
            App.renderAccounts();
        });
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Заполнение выпадающего списка категорий в фильтрах истории операций.
 *
 * Собирает только те категории, которые реально есть в истории
 * (с учётом выбранного типа операции). Сортирует по алфавиту.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.renderHistoryCategoryFilter = function renderHistoryCategoryFilter() {
    const select = document.getElementById('histCategory');
    if (!select) return;

    const currentVal = select.value;
    const typeFilter = document.getElementById('histType').value;

    // Собираем все уникальные категории из истории
    const allCats = new Set();
    App.state.transactions.forEach(tx => {
        if (typeFilter !== 'all' && tx.type !== typeFilter) return;
        const cat = (tx.category || '').trim() || 'Без категории';
        allCats.add(cat);
    });

    // Сортируем по алфавиту
    const sortedCats = Array.from(allCats).sort();

    select.innerHTML = `<option value="all">Все категории</option>` +
        sortedCats.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');

    // Восстанавливаем выбранное значение, если оно еще есть в списке
    if (sortedCats.includes(currentVal)) {
        select.value = currentVal;
    } else {
        select.value = 'all';
    }
}