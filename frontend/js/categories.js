/** Работа с категориями */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/** Получение всего списка категорий для расходов или доходов.
 * Список = встроенные категории  + пользовательские
 * (App.state.customCategories). Дубликаты убираются через Set.
 * @param {'expense'|'income'} type — тип категорий
 * @returns {string[]} массив уникальных названий категорий
 * @example App.getAllCategories('expense') // → ['Еда', 'Кафе', ..., 'Моя категория']
 */
App.getAllCategories = function getAllCategories(type) {
    const base = App.DEFAULT_CATEGORIES[type] || [];        // встроенные
    const custom = App.state.customCategories[type] || [];  // пользовательские
    // Set убирает дубликаты, spread [...] превращает обратно в массив
    return [...new Set([...base, ...custom])];
}

/** Заполнение выпадающего списка и поля автодополнения (своя категория) категорий
 * в форме добавления операции.
 * Поведение зависит от типа операции:
 *   — transfer: поля категорий скрываются (перевод не имеет категории);
 *   — expense/income: заполняются select и datalist.
 * Вызывается при старте и после изменения типа операции / добавления
 * новой пользовательской категории.
 * @returns {void}
 */
App.updateCategorySelects = function updateCategorySelects() {
    const type = document.getElementById('txType').value;           // тип операции (расход/доход/перевод)
    const isTransfer = (type === 'transfer');                       // флаг перевода
    const selectEl = document.getElementById('txCategorySelect');   // выпадающий список категорий
    const selectEl2 = document.getElementById('txCategory');        // поле ручного ввода категории
    const datalistEl = document.getElementById('customCategories'); // подсказки для input

    // Для перевода — скрываем поля категорий и очищаем подсказки
    if (isTransfer) {
        selectEl.style.display = 'none';
        selectEl2.style.display = 'none';
        datalistEl.innerHTML = '';
        return;
    }

    // Для расхода/дохода — показываем поля
    selectEl.style.display = 'block';
    selectEl2.style.display = 'block';

    const categories = App.getAllCategories(type);
    // Заголовок в select зависит от типа операции
    const selectLabel = type === 'expense' ? '— Расход —' : '— Доход —';

    // Заполняем select: первая пустая опция + все категории
    selectEl.innerHTML = `<option value="">${selectLabel} (выберите)</option>` +
        categories.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');

    // Заполняем datalist для автодополнения при ручном вводе
    datalistEl.innerHTML = categories
        .map(c => `<option value="${App.escapeHtml(c)}">`)
        .join('');
}

/** Заполнение списка категорий в модальном окне редактирования операции.
 * Похоже на updateCategorySelects(), но работает с полями модалки
 * (editCategorySelect / editCategory / customCategoriesEdit).
 * @param {string} type — тип операции ('expense' | 'income' | 'transfer')
 * @returns {void}
 */
App.updateEditCategorySelects = function updateEditCategorySelects(type) {
    const selectEl = document.getElementById('editCategorySelect');
    const datalistEl = document.getElementById('customCategoriesEdit');

    // Для перевода категории не нужны — используем категории расходов как fallback
    const categories = App.getAllCategories(type === 'income' ? 'income' : 'expense');

    selectEl.innerHTML = `<option value="">— Выберите категорию —</option>` +
        categories.map(c => `<option value="${App.escapeHtml(c)}">${App.escapeHtml(c)}</option>`).join('');

    datalistEl.innerHTML = categories
        .map(c => `<option value="${App.escapeHtml(c)}">`)
        .join('');
}

/* ───────────────────────────────────────── CRUD функции ───────────────────────────────────────── */
/** Запоминание пользовательской категории.
 * Если пользователь ввёл категорию, которой ещё нет в списке, — добавляем
 * её в App.state.customCategories, чтобы она появилась в подсказках в следующий раз.
 * Защита:
 *   — пустые строки игнорируются;
 *   — тип должен быть 'expense' или 'income';
 *   — дубликаты не добавляются;
 *   — максимум 50 пользовательских категорий на тип (старые вытесняются).
 * @param {'expense'|'income'} type — тип операции
 * @param {string} category — введённая пользователем категория
 * @returns {void}
 */
App.rememberCustomCategory = function rememberCustomCategory(type, category) {
    const trimmed = (category || '').trim();
    if (!trimmed) return;
    if (type !== 'expense' && type !== 'income') return;

    const all = App.getAllCategories(type);
    if (all.includes(trimmed)) return;

    App.state.customCategories[type].push(trimmed);
    if (App.state.customCategories[type].length > 50) {
        App.state.customCategories[type].shift();
    }
    App.saveLocalSettings();  
}
