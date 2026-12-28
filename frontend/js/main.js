/* Точка входа: общая отрисовка, инициализация и обработчики событий.
 * Этот файл подключается последним — к моменту вызова init() все функции
 * остальных модулей уже должны быть доступны через App. */
window.App = window.App || {};

/** Отрисовка всех блоков интерфейса разом.
 * Вынесено отдельно, чтобы init() читался как оглавление:
 * «загрузили данные → отрисовали всё → повесили события».
 */
function renderAll() {
    App.renderSummary();               // карточки сводки (чистый капитал, долги и т.д.)
    App.renderAccounts();              // список счетов
    App.renderTransactions();          // история операций
    App.renderAccountSelect();         // выпадающие списки счетов в форме операции
    App.renderStats();                 // статистика (полоски + диаграмма)
    App.renderBudgetCategorySelect();  // список категорий в форме бюджета
    App.renderBudgets();               // список бюджетов
    App.renderHistoryCategoryFilter(); // категории в фильтре истории
    App.renderRegularAccountSelect();
    App.renderRegulars();
    App.renderRegularCategorySelect(document.getElementById('regType').value);

    // Поля курсов тоже должны показывать актуальное состояние
    document.getElementById('rateUsd').value = App.state.rates.USD;
    document.getElementById('rateVnd').value = App.state.rates.VND;

    // План, остаток записей и выбранное пространство в меню аккаунта
    if (typeof App.updateAuthUI === 'function') App.updateAuthUI();
}

// Импорт бэкапа (data.js) вызывает App.renderAll(), поэтому дублируем
// функцию в общем пространстве имён App.
App.renderAll = renderAll;

/** Переключает основную вкладку (история/счета/бюджеты/автоплатежи/статистика).
 * Используется и кликами по боковому меню, и поиском на верхней панели.
 * @param {string} tabName — значение data-tab нужной вкладки
 * @returns {void}
 */
App.switchTab = function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.toggle('active', content.id === `tab-${tabName}`);
    });
    document.querySelectorAll('.workspace-row').forEach(row => {
        row.classList.toggle('accounts-active', tabName === 'accounts');
    });
    App.closeAccountMenu();
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Инициализация приложения.
 *
 * Это «точка входа»: вызывается один раз в самом низу файла (`init();`).
 *
 * Порядок важен:
 *   1. Сначала load() — иначе отрисуются пустые данные.
 *   2. Потом renderAll() — заполняем экран.
 *   3. Затем начальные значения форм.
 *   4. В конце — обработчики событий.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
async function init() {
    // ── 0. Авторизация ────────────────────────────────────────────────────
    // Без входа приложение не загружает финансовые данные.
    if (typeof App.initAuth === 'function') {
        const authorized = await App.initAuth();
        if (!authorized) return;
    }

    // ── 1. Загрузка данных ────────────────────────────────────────────────
    try {
        await App.load();
    } catch (e) {
        console.error(e);
        if (e && e.status === 401) return;
        alert('Не удалось загрузить данные с сервера: ' + e.message);
        return;
    }

    // ── 2. Первичная отрисовка интерфейса ─────────────────────────────────
    renderAll();

    // ── 3. Начальные значения форм ────────────────────────────────────────
    // Сегодняшняя дата в форме новой операции
    document.getElementById('txDate').valueAsDate = new Date();
    // Заполняем select и datalist категорий в форме операции
    App.updateCategorySelects();

    // ── 4. Подключение обработчиков событий ───────────────────────────────
    setupNavigationEvents();   // переключение основных вкладок и вкладок статистики
    setupAccountEvents();      // добавление счёта, показ/скрытие формы, фильтры
    setupTransactionEvents();  // добавление операции, смена типа, автоподстановка суммы, категории
    setupBudgetEvents();       // добавление бюджета
    setupStatsEvents();        // фильтры периода и валют в статистике
    setupHistoryEvents();      // фильтры истории операций
    setupModalEvents();        // сохранение и закрытие модальных окон (операции и бюджеты)
    setupSettingsEvents();     // курсы валют, экспорт и импорт бэкапа
    setupRegularEvents();      // обработчики регулярных операций
}

// #region Обработчики
/**
 * ───────────────────────────────────────────────────────────────────────────
 * Переключение основных вкладок (История / Счета / Бюджеты)
 * и вкладок статистики (По шкалам / Диаграмма).
 *
 * Работает по data-атрибутам:
 *   кнопка:  data-tab="accounts"        → контент: id="tab-accounts"
 *   кнопка:  data-stat-tab="pie"        → контент: id="stat-tab-pie"
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupNavigationEvents() {
    // ─── Основные вкладки левой колонки ───────────────────────────────────
    const tabBtns = document.querySelectorAll('.tab-btn');

    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            App.switchTab(btn.dataset.tab);
        });
    });

    // ─── Вкладки статистики ───────────────────────────────────────────────
    const statTabBtns = document.querySelectorAll('.stats-tab-btn');
    const statTabContents = document.querySelectorAll('.stat-tab-content');

    statTabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            statTabBtns.forEach(b => b.classList.remove('active'));
            statTabContents.forEach(c => c.classList.remove('active'));

            btn.classList.add('active');

            const targetId = 'stat-tab-' + btn.dataset.statTab;
            document.getElementById(targetId).classList.add('active');
        });
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для раздела «Мои счета»:
 *   — добавление счёта;
 *   — Enter в поле названия = добавить;
 *   — показ/скрытие формы добавления;
 *   — фильтры по типу и валюте (setupFilters уже существует отдельно).
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupAccountEvents() {
    // Кнопка «Добавить» в форме счёта
    document.getElementById('addBtn').addEventListener('click', App.addAccount);

    // Enter в поле названия — тоже добавляет счёт
    document.getElementById('accName').addEventListener('keydown', e => {
        if (e.key === 'Enter') App.addAccount();
    });

    // Показ/скрытие формы добавления счёта
    const toggleBtn = document.getElementById('toggleAddAccountBtn');
    const addForm = document.getElementById('addAccountForm');

    toggleBtn.addEventListener('click', () => {
        const isHidden = addForm.style.display === 'none';
        addForm.style.display = isHidden ? 'block' : 'none';
        toggleBtn.classList.toggle('is-open', isHidden);
        toggleBtn.title = isHidden ? 'Скрыть форму' : 'Добавить счёт';
        toggleBtn.setAttribute('aria-label', isHidden ? 'Скрыть форму добавления счёта' : 'Добавить счёт');
    });

    // Фильтры по типу счёта и валюте
    App.setupFilters();

    // Меню «⋮» в строке счёта: редактирование и удаление
    document.getElementById('accountMenuEdit').addEventListener('click', () => {
        const id = App.ui.currentAccountMenuId;
        App.closeAccountMenu();
        if (id) App.openEditAccountModal(id);
    });
    document.getElementById('accountMenuDelete').addEventListener('click', () => {
        const id = App.ui.currentAccountMenuId;
        App.closeAccountMenu();
        if (id) App.deleteAccount(id);
    });

    // Закрываем меню при клике вне него или по Escape
    document.addEventListener('click', (e) => {
        if (!document.getElementById('accountActionMenu')?.hidden) {
            const menu = document.getElementById('accountActionMenu');
            if (menu.contains(e.target) || e.target.closest?.('.row-menu-btn')) return;
            App.closeAccountMenu();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') App.closeAccountMenu();
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для формы новой операции:
 *   — добавление операции;
 *   — смена типа (расход/доход/перевод);
 *   — синхронизация select ↔ input для категории;
 *   — автоподстановка суммы при переводе между одинаковыми валютами.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupTransactionEvents() {
    // Кнопка «Добавить операцию»
    document.getElementById('addTxBtn').addEventListener('click', App.addTransaction);

    // Смена типа операции — переключаем видимость полей и обновляем категории
    document.getElementById('txType').addEventListener('change', () => {
        App.toggleTxType();
        App.renderBudgetCategorySelect();
    });

    // ─── Синхронизация select и input для категории ───────────────────────
    // Выбрали в select — очищаем input
    document.getElementById('txCategorySelect').addEventListener('change', (e) => {
        if (e.target.value) {
            document.getElementById('txCategory').value = '';
        }
    });

    // Начали вводить в input — сбрасываем select
    document.getElementById('txCategory').addEventListener('input', (e) => {
        if (e.target.value) {
            document.getElementById('txCategorySelect').value = '';
        }
    });

    // ─── Автоподстановка суммы при переводе между одинаковыми валютами ────
    document.getElementById('txFromAmount').addEventListener('input', (e) => {
        const fromId = document.getElementById('txFromAccount').value;
        const toId = document.getElementById('txToAccount').value;
        const fromAcc = App.state.accounts.find(a => a.id === fromId);
        const toAcc = App.state.accounts.find(a => a.id === toId);

        // Если валюты совпадают — сумма зачисления = сумма списания
        if (fromAcc && toAcc && fromAcc.currency === toAcc.currency) {
            document.getElementById('txToAmount').value = e.target.value;
        }
    });

    // При смене счетов в переводе — пересчитываем автоподстановку
    document.getElementById('txFromAccount').addEventListener('change', () => {
        document.getElementById('txFromAmount').dispatchEvent(new Event('input'));
    });
    document.getElementById('txToAccount').addEventListener('change', () => {
        document.getElementById('txFromAmount').dispatchEvent(new Event('input'));
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для раздела «Бюджеты»:
 *   — кнопка «Добавить» лимит.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupBudgetEvents() {
    document.getElementById('addBudgetBtn').addEventListener('click', App.addBudget);
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для блока «Статистика»:
 *   — смена периода (включая «Свой период» с датами);
 *   — смена валюты;
 *   — чекбоксы «Расходы / Доходы / Переводы».
 *
 * Любое изменение настроек сразу перерисовывает статистику через App.renderStats().
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupStatsEvents() {
    const statPeriodSelect = document.getElementById('statPeriod');
    const customDateGroup = document.getElementById('customDateGroup');

    // Период: при выборе «Свой период» показываем поля с датами
    statPeriodSelect.addEventListener('change', (e) => {
        if (e.target.value === 'custom') {
            customDateGroup.style.display = 'flex';
            // Даты по умолчанию: начало текущего месяца — сегодня
            const now = new Date();
            const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
            document.getElementById('statDateFrom').valueAsDate = firstDay;
            document.getElementById('statDateTo').valueAsDate = now;
        } else {
            customDateGroup.style.display = 'none';
        }
        App.renderStats();
    });

    // Изменение дат / валюты / чекбоксов — сразу пересчитываем статистику
    document.getElementById('statDateFrom').addEventListener('change', App.renderStats);
    document.getElementById('statDateTo').addEventListener('change', App.renderStats);
    document.getElementById('statCurrency').addEventListener('change', App.renderStats);
    document.getElementById('statIncludeTransfers').addEventListener('change', App.renderStats);
    document.getElementById('statIncludeExpenses').addEventListener('change', App.renderStats);
    document.getElementById('statIncludeIncomes').addEventListener('change', App.renderStats);
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для фильтров истории операций:
 *   — период (текущий / прошлый месяц / всё время / свой);
 *   — тип операции;
 *   — категория;
 *   — поиск по категории и комментарию.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupHistoryEvents() {
    const histPeriod = document.getElementById('histPeriod');
    const histCustomDateGroup = document.getElementById('histCustomDateGroup');

    // Период: при выборе «Свой период» показываем поля с датами
    histPeriod.addEventListener('change', (e) => {
        if (e.target.value === 'custom') {
            histCustomDateGroup.style.display = 'flex';
            // Даты по умолчанию: начало текущего месяца — сегодня
            const now = new Date();
            const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
            document.getElementById('histDateFrom').valueAsDate = firstDay;
            document.getElementById('histDateTo').valueAsDate = now;
        } else {
            histCustomDateGroup.style.display = 'none';
        }
        App.renderTransactions();
    });

    // Изменение дат периода
    document.getElementById('histDateFrom').addEventListener('change', App.renderTransactions);
    document.getElementById('histDateTo').addEventListener('change', App.renderTransactions);

    // Смена типа — обновляем список категорий в фильтре и перерисовываем
    document.getElementById('histType').addEventListener('change', () => {
        App.renderHistoryCategoryFilter();
        App.renderTransactions();
    });

    // Категория и поиск
    document.getElementById('histCategory').addEventListener('change', App.renderTransactions);
    document.getElementById('histSearch').addEventListener('input', (e) => {
        // Поиск находится на верхней панели и относится к истории:
        // при вводе запроса автоматически открываем вкладку «История».
        if (e.target.value.trim()) App.switchTab('history');
        App.renderTransactions();
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для модальных окон:
 *   — редактирование операции (сохранение + закрытие по фону);
 *   — редактирование бюджета (сохранение + закрытие по фону);
 *   — синхронизация select ↔ input для категории в модалке операции.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupModalEvents() {
    // ─── Модалка редактирования операции ──────────────────────────────────
    document.getElementById('saveEditBtn').addEventListener('click', App.saveEditModal);

    // Закрытие по клику на тёмный фон (сам оверлей, не контент)
    document.getElementById('editModal').addEventListener('click', (e) => {
        if (e.target.id === 'editModal') App.closeEditModal();
    });

    // Синхронизация select ↔ input для категории в модалке
    document.getElementById('editCategorySelect').addEventListener('change', (e) => {
        if (e.target.value) {
            document.getElementById('editCategory').value = '';
        }
    });
    document.getElementById('editCategory').addEventListener('input', (e) => {
        if (e.target.value) {
            document.getElementById('editCategorySelect').value = '';
        }
    });

    // ─── Модалка редактирования бюджета ───────────────────────────────────
    document.getElementById('saveEditBudgetBtn').addEventListener('click', App.saveEditBudgetModal);

    // Закрытие по клику на тёмный фон
    document.getElementById('editBudgetModal').addEventListener('click', (e) => {
        if (e.target.id === 'editBudgetModal') App.closeEditBudgetModal();
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Обработчики для блока «Настройки»:
 *   — загрузка курсов из интернета;
 *   — экспорт бэкапа;
 *   — импорт бэкапа;
 *   — кнопка «Применить» для ручного ввода курсов (внутри setupRates).
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
function setupSettingsEvents() {
    // Кнопка «🌐 Из интернета»
    document.getElementById('fetchRatesBtn').addEventListener('click', App.fetchOnlineRates);

    // Скачать бэкап
    document.getElementById('exportBtn').addEventListener('click', App.exportData);

    // Загрузить бэкап (событие change у file input)
    document.getElementById('importFile').addEventListener('change', App.importData);

    // Модальное окно импорта: кнопка «Закрыть» и клик по фону
    document.getElementById('importCloseBtn').addEventListener('click', App.closeImportModal);
    document.getElementById('importModal').addEventListener('click', (e) => {
        if (e.target.id === 'importModal') App.closeImportModal();
    });

    // Поля курсов и кнопка «Применить»
    App.setupRates();
}

function setupRegularEvents() {
    document.getElementById('addRegularBtn').addEventListener('click', App.addRegular);

    // Обработчики для модального окна регулярных операций
    document.getElementById('confirmRegularBtn').addEventListener('click', App.confirmRegular);
    document.getElementById('skipRegularBtn').addEventListener('click', App.skipRegular);

    // Проверяем наступившие даты при запуске (с небольшой задержкой, чтобы DOM прогрузился)
    setTimeout(App.checkRegulars, 1000);

    // Обработчик смены типа операции для регулярных (обновляет категории)
    document.getElementById('regType').addEventListener('change', (e) => {
        App.renderRegularCategorySelect(e.target.value);
    });

    // Синхронизация категорий для регулярных операций
    document.getElementById('regCategorySelect').addEventListener('change', (e) => {
        if (e.target.value) document.getElementById('regCategory').value = '';
    });
    document.getElementById('regCategory').addEventListener('input', (e) => {
        if (e.target.value) document.getElementById('regCategorySelect').value = '';
    });

    // Логика переключения полей периода
    document.getElementById('regPeriod').addEventListener('change', (e) => {
        const period = e.target.value;
        const dayInput = document.getElementById('regDay');
        const intervalInput = document.getElementById('regInterval');

        if (period === 'daily') {
            dayInput.style.display = 'none';
            intervalInput.style.display = 'none';
        } else if (period === 'weekly') {
            dayInput.style.display = 'none';
            intervalInput.style.display = 'none';
        } else if (period === 'monthly') {
            dayInput.style.display = 'block';
            dayInput.placeholder = 'День (1-31)';
            intervalInput.style.display = 'none';
        } else if (period === 'yearly') {
            dayInput.style.display = 'block';
            dayInput.placeholder = 'День (1-31)';
            intervalInput.style.display = 'block';
            intervalInput.placeholder = 'Месяц (1-12)';
            intervalInput.value = '1'; // По умолчанию январь
        } else if (period === 'custom') {
            dayInput.style.display = 'none';
            intervalInput.style.display = 'block';
            intervalInput.placeholder = 'Дней';
            intervalInput.value = '14';
        }
    });

    // Первичная инициализация полей периода
    document.getElementById('regPeriod').dispatchEvent(new Event('change'));

    // Первичное заполнение категорий и счетов для автоплатежей
    App.renderRegularCategorySelect(document.getElementById('regType').value);

    // Обработчики для модального окна редактирования автоплатежа
    document.getElementById('saveEditRegularBtn').addEventListener('click', App.saveEditRegularModal);
    document.getElementById('editRegularModal').addEventListener('click', (e) => {
        if (e.target.id === 'editRegularModal') App.closeEditRegularModal();
    });

    // Синхронизация категорий в модальном окне редактирования
    document.getElementById('editRegCategorySelect').addEventListener('change', (e) => {
        if (e.target.value) document.getElementById('editRegCategory').value = '';
    });
    document.getElementById('editRegCategory').addEventListener('input', (e) => {
        if (e.target.value) document.getElementById('editRegCategorySelect').value = '';
    });

    // Смена типа в модальном окне редактирования
    document.getElementById('editRegType').addEventListener('change', (e) => {
        App.renderEditRegularCategorySelect(e.target.value);
    });

    // Логика переключения полей периода в модальном окне редактирования
    document.getElementById('editRegPeriod').addEventListener('change', (e) => {
        const period = e.target.value;
        const dayInput = document.getElementById('editRegDay');
        const intervalInput = document.getElementById('editRegInterval');

        if (period === 'daily' || period === 'weekly') {
            dayInput.style.display = 'none';
            intervalInput.style.display = 'none';
        } else if (period === 'monthly') {
            dayInput.style.display = 'block';
            dayInput.placeholder = 'День (1-31)';
            intervalInput.style.display = 'none';
        } else if (period === 'yearly') {
            dayInput.style.display = 'block';
            dayInput.placeholder = 'День (1-31)';
            intervalInput.style.display = 'block';
            intervalInput.placeholder = 'Месяц (1-12)';
        } else if (period === 'custom') {
            dayInput.style.display = 'none';
            intervalInput.style.display = 'block';
            intervalInput.placeholder = 'Дней';
        }
    });

}
// #endregion

init();
