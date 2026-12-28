/** Статистика */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Фильтрация операций для статистики по периоду и типу.
 *
 * @param {{period: string, includeExpenses: boolean, includeIncomes: boolean, includeTransfers: boolean}} opts
 * @returns {Array<Object>} отфильтрованный массив операций
 * ───────────────────────────────────────────────────────────────────────────
 */
App.filterStatsTransactions = function filterStatsTransactions(opts) {
    const { period, includeExpenses, includeIncomes, includeTransfers } = opts;

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    return App.state.transactions.filter(tx => {
        // Фильтр по типу
        if (tx.type === 'expense' && !includeExpenses) return false;
        if (tx.type === 'income' && !includeIncomes) return false;
        if (tx.type === 'transfer' && !includeTransfers) return false;

        // Фильтр по периоду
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
            const fromVal = document.getElementById('statDateFrom').value;
            const toVal = document.getElementById('statDateTo').value;
            const fromDate = fromVal ? new Date(fromVal) : new Date(0);
            const toDate = toVal ? new Date(toVal) : new Date(8640000000000000);

            fromDate.setHours(0, 0, 0, 0);
            toDate.setHours(23, 59, 59, 999);

            return txDate >= fromDate && txDate <= toDate;
        }
        return true; // all
    });
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Группировка операций по категориям с пересчётом в целевую валюту.
 *
 * Возвращает:
 *   categories     — { [type::name]: { type, name, sum } }
 *   totalExpense   — общая сумма расходов
 *   totalIncome    — общая сумма доходов
 *   totalTransfer  — общая сумма переводов
 *
 * @param {Array<Object>} txs — отфильтрованные операции
 * @param {string} targetCur — целевая валюта ('RUB' | 'USD' | 'VND')
 * @returns {{categories: Object, totalExpense: number, totalIncome: number, totalTransfer: number}}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.groupStatsByCategory = function groupStatsByCategory(txs, targetCur) {
    const categories = {};
    let totalExpense = 0;
    let totalIncome = 0;
    let totalTransfer = 0;

    txs.forEach(tx => {
        const catName = (tx.type === 'transfer')
            ? 'Перевод'
            : ((tx.category || '').trim() || 'Без категории');

        const key = tx.type + '::' + catName;
        const convertedAmount = App.convertCurrency(tx.amount, tx.currency, targetCur);

        if (!categories[key]) {
            categories[key] = { type: tx.type, name: catName, sum: 0 };
        }
        categories[key].sum += convertedAmount;

        if (tx.type === 'expense') totalExpense += convertedAmount;
        else if (tx.type === 'income') totalIncome += convertedAmount;
        else if (tx.type === 'transfer') totalTransfer += convertedAmount;
    });

    return { categories, totalExpense, totalIncome, totalTransfer };
}

/**
 * Сортировка категорий: сначала расходы, потом доходы, потом переводы;
 * внутри группы — по убыванию суммы.
 * @param {Array<Object>} cats — массив категорий
 * @returns {Array<Object>} отсортированный массив
 */
App.sortStatsCategories = function sortStatsCategories(cats) {
    const typeOrder = { 'expense': 1, 'income': 2, 'transfer': 3 };
    return [...cats].sort((a, b) => {
        if (typeOrder[a.type] !== typeOrder[b.type]) {
            return typeOrder[a.type] - typeOrder[b.type];
        }
        return b.sum - a.sum;
    });
}

/**
 * Иконка и цвет для типа операции.
 * @param {string} type — 'expense' | 'income' | 'transfer'
 * @returns {{icon: string, color: string, sign: string}}
 */
App.getTypeStyle = function getTypeStyle(type) {
    if (type === 'expense') return { icon: '🔴', color: '#c62828', sign: '−' };
    if (type === 'income') return { icon: '🟢', color: '#2e7d32', sign: '+' };
    return { icon: '🔄', color: '#ff9800', sign: '' }; // transfer
}

/**
 * HTML для полосок статистики (вкладка «По шкалам»).
 * @param {Array<Object>} sortedCats — отсортированные категории
 * @param {number} totalAmount — общая сумма
 * @param {string} symbol — символ валюты
 * @param {string[]} colors — палитра цветов
 * @returns {string}
 */
App.renderStatsBars = function renderStatsBars(sortedCats, totalAmount, symbol, colors) {
    return sortedCats.map((cat, index) => {
        const percent = totalAmount > 0 ? ((cat.sum / totalAmount) * 100).toFixed(1) : '0.0';
        const color = colors[index % colors.length];
        const { icon, color: valueColor, sign } = App.getTypeStyle(cat.type);

        return `
      <div class="stat-row">
        <div class="stat-info">
          <span class="stat-category">
            <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:${color}; margin-right:6px;"></span>
            ${icon} ${App.escapeHtml(cat.name)} 
            <span style="color:#888; font-size:12px; font-weight:normal;">(${percent}%)</span>
          </span>
          <span class="stat-value" style="color:${valueColor};">${sign}${App.fmtNum(cat.sum)} ${symbol}</span>
        </div>
        <div class="stat-bar-bg">
          <div class="stat-bar-fill" style="width: ${percent}%; background: ${color};"></div>
        </div>
      </div>
    `;
    }).join('');
}

/**
 * HTML для легенды и conic-gradient круговой диаграммы.
 * @param {Array<Object>} sortedCats — отсортированные категории
 * @param {number} totalAmount — общая сумма
 * @param {string} symbol — символ валюты
 * @param {string[]} colors — палитра цветов
 * @returns {{gradient: string, legendHTML: string}}
 */
App.buildPieChart = function buildPieChart(sortedCats, totalAmount, symbol, colors) {
    let currentAngle = 0;
    const gradientParts = [];
    let legendHTML = '';

    sortedCats.forEach((cat, index) => {
        const percent = totalAmount > 0 ? (cat.sum / totalAmount) * 100 : 0;
        const color = colors[index % colors.length];

        const startAngle = currentAngle;
        const endAngle = currentAngle + percent;

        gradientParts.push(`${color} ${startAngle}% ${endAngle}%`);
        currentAngle = endAngle;

        const { icon, color: valueColor, sign } = App.getTypeStyle(cat.type);

        legendHTML += `
      <div class="pie-legend-item">
        <div class="pie-legend-label">
          <span class="pie-legend-color" style="background:${color}"></span>
          ${icon} ${App.escapeHtml(cat.name)} (${percent.toFixed(1)}%)
        </div>
        <div class="pie-legend-value" style="color:${valueColor};">${sign}${App.fmtNum(cat.sum)} ${symbol}</div>
      </div>
    `;
    });

    return {
        gradient: `conic-gradient(${gradientParts.join(', ')})`,
        legendHTML
    };
}

/**
 * HTML для центра круговой диаграммы (расходы, доходы, чистый итог).
 * @param {number} totalExpense — сумма расходов
 * @param {number} totalIncome — сумма доходов
 * @param {string} symbol — символ валюты
 * @returns {string}
 */
App.buildPieCenter = function buildPieCenter(totalExpense, totalIncome, symbol) {
    const netTotal = totalIncome - totalExpense;
    const netAbs = Math.abs(netTotal);
    const netSign = netTotal >= 0 ? '+' : '−';
    const netColor = netTotal >= 0 ? '#2e7d32' : '#c62828';

    return `
    <span>ВСЕГО</span>
    <div class="center-row" style="justify-content: center; gap: 6px; margin-bottom: 4px;">
      <span style="font-size: 14px;">🔴</span> 
      <span style="color: #c62828; font-weight: 700; font-size: 13px;">−${App.fmtNum(Math.abs(totalExpense))}</span>
    </div>
    <div class="center-row" style="justify-content: center; gap: 6px; margin-bottom: 4px;">
      <span style="font-size: 14px;">🟢</span> 
      <span style="color: #2e7d32; font-weight: 700; font-size: 13px;">+${App.fmtNum(Math.abs(totalIncome))}</span>
    </div>
    <div class="center-total" style="justify-content: center;">
      <span style="color:${netColor}; font-size: 14px; font-weight: 700;">${netSign}${App.fmtNum(netAbs)} ${symbol}</span>
    </div>
  `;
}

/**
 * Итоговая сумма для вкладки «По шкалам» (с учётом чекбоксов).
 * @param {number} totalExpense
 * @param {number} totalIncome
 * @param {boolean} includeExpenses
 * @param {boolean} includeIncomes
 * @param {string} symbol
 * @returns {string}
 */
App.buildBarsTotal = function buildBarsTotal(totalExpense, totalIncome, includeExpenses, includeIncomes, symbol) {
    if (includeExpenses && includeIncomes) {
        const netTotal = totalIncome - totalExpense;
        const netAbs = Math.abs(netTotal);
        const netSign = netTotal < 0 ? '−' : netTotal > 0 ? '+' : '';
        return `${netSign}${App.fmtNum(netAbs)} ${symbol}`;
    }
    if (includeExpenses && !includeIncomes) return `−${App.fmtNum(totalExpense)} ${symbol}`;
    if (!includeExpenses && includeIncomes) return `+${App.fmtNum(totalIncome)} ${symbol}`;
    return `0 ${symbol}`;
}

/** Считает дельту «доходы минус расходы» по месяцам года в рублях.
 * Переводы в расчёт не входят. Все суммы приводятся к рублям по
 * текущим курсам, чтобы значения были сопоставимы между валютами.
 * @param {number} [year] — год, по умолчанию текущий
 * @returns {number[]} массив из 12 чисел (январь…декабрь)
 */
App.getMonthlyDeltaRub = function getMonthlyDeltaRub(year = new Date().getFullYear()) {
    const deltas = Array.from({ length: 12 }, () => 0);

    App.state.transactions.forEach(tx => {
        if (tx.type !== 'income' && tx.type !== 'expense') return;

        const date = App.parseLocalDate(tx.date);
        if (date.getFullYear() !== year) return;

        const amountRub = App.toRub(tx.amount, tx.currency);
        deltas[date.getMonth()] += tx.type === 'income' ? amountRub : -amountRub;
    });

    return deltas;
}

/** Рисует SVG-график дельты по месяцам текущего года.
 * Пока в нём отображается только «доходы − расходы»; при изменении
 * данных график перерисовывается через App.renderStats().
 * @returns {void}
 */
App.renderDeltaChart = function renderDeltaChart() {
    const container = document.getElementById('deltaChart');
    if (!container) return;

    const year = new Date().getFullYear();
    const deltas = App.getMonthlyDeltaRub(year);
    const width = 760;
    const height = 230;
    const pad = { top: 18, right: 64, bottom: 28, left: 14 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    const plotBottom = height - pad.bottom;

    let minValue = Math.min(0, ...deltas);
    let maxValue = Math.max(0, ...deltas);
    let step;

    if (minValue === 0 && maxValue === 0) {
        // Пустой график всё равно должен выглядеть как шкала 0…1000.
        step = 250;
    } else {
        const range = Math.max(maxValue - minValue, 1);
        const rough = range / 4;
        const power = Math.pow(10, Math.floor(Math.log10(rough)));
        const norm = rough / power;
        let nice;
        if (norm <= 1) nice = 1;
        else if (norm <= 2) nice = 2;
        else if (norm <= 2.5) nice = 2.5;
        else if (norm <= 5) nice = 5;
        else nice = 10;
        step = nice * power;
    }

    const yMin = Math.floor(minValue / step) * step;
    let yMax = Math.ceil(maxValue / step) * step;
    if (yMin === yMax) yMax = yMin + step * 4;

    const yScale = value => pad.top + ((yMax - value) / (yMax - yMin || 1)) * plotHeight;
    const xScale = index => pad.left + (index / 11) * plotWidth;
    const points = deltas.map((value, index) => [xScale(index), yScale(value)]);

    // Плавная линия через точки (Catmull-Rom → кубические кривые Безье).
    const buildLinePath = pts => {
        if (!pts.length) return '';
        if (pts.length === 1) return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;

        let path = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i - 1] || pts[i];
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const p3 = pts[i + 2] || p2;
            const c1x = p1[0] + (p2[0] - p0[0]) / 6;
            const c1y = p1[1] + (p2[1] - p0[1]) / 6;
            const c2x = p2[0] - (p3[0] - p1[0]) / 6;
            const c2y = p2[1] - (p3[1] - p1[1]) / 6;
            path += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
        }
        return path;
    };

    const linePath = buildLinePath(points);
    const areaPath = `${linePath} L ${points[11][0].toFixed(1)} ${plotBottom} L ${points[0][0].toFixed(1)} ${plotBottom} Z`;

    const months = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
        'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

    const formatTick = value => {
        const formatter = new Intl.NumberFormat('ru-RU', {
            maximumFractionDigits: 2,
            useGrouping: false
        });
        return formatter.format(value);
    };

    const formatDelta = value => {
        if (value === 0) return '0 ₽';
        return `${value > 0 ? '+' : '−'}${App.fmtNum(Math.abs(value))} ₽`;
    };

    const ticks = [];
    for (let value = yMin; value <= yMax + step * 0.0001; value += step) {
        ticks.push(Number(value.toFixed(6)));
    }

    const gridLines = ticks.map(value => {
        const y = yScale(value).toFixed(1);
        return `<line class="delta-chart-grid" x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"></line>`;
    }).join('');

    const tickLabels = ticks.map(value => {
        const y = (yScale(value) + 3).toFixed(1);
        return `<text class="delta-chart-tick" x="${width - pad.right + 10}" y="${y}" text-anchor="start">${formatTick(value)}</text>`;
    }).join('');

    const zeroLine = yMin < 0
        ? `<line class="delta-chart-zero" x1="${pad.left}" y1="${yScale(0).toFixed(1)}" x2="${width - pad.right}" y2="${yScale(0).toFixed(1)}"></line>`
        : '';

    const dots = points.map((point, index) => `
        <circle class="delta-chart-point" cx="${point[0].toFixed(1)}" cy="${point[1].toFixed(1)}" r="3">
            <title>${months[index]}: ${formatDelta(deltas[index])}</title>
        </circle>`).join('');

    const xLabels = months.map((_, index) => {
        const x = xScale(index).toFixed(1);
        return `<text class="delta-chart-x-label" x="${x}" y="${plotBottom + 15}" text-anchor="middle">${index + 1}</text>`;
    }).join('');

    container.innerHTML = `
      <svg class="delta-chart-svg" viewBox="0 0 ${width} ${height}" role="img"
        aria-label="Дельта доходов и расходов по месяцам ${year} года">
        <defs>
          <linearGradient id="deltaAreaGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#4F8BC9" stop-opacity="0.55"></stop>
            <stop offset="100%" stop-color="#4F8BC9" stop-opacity="0.02"></stop>
          </linearGradient>
        </defs>
        ${gridLines}
        ${zeroLine}
        <line class="delta-chart-axis" x1="${pad.left}" y1="${plotBottom}" x2="${width - pad.right}" y2="${plotBottom}"></line>
        <line class="delta-chart-axis" x1="${width - pad.right}" y1="${pad.top}" x2="${width - pad.right}" y2="${plotBottom}"></line>
        <path class="delta-chart-area" d="${areaPath}" fill="url(#deltaAreaGradient)"></path>
        <path class="delta-chart-line" d="${linePath}"></path>
        ${dots}
        ${tickLabels}
        ${xLabels}
      </svg>
    `;
}

/**
 * ───────────────────────────────────────────────────────────────────────────
 * Отрисовка блока «Статистика»: полоски + круговая диаграмма + итоги.
 * @returns {void}
 * ───────────────────────────────────────────────────────────────────────────
 */
App.renderStats = function renderStats() {
    // Этот график не зависит от фильтров статистики — он всегда
    // показывает дельту по месяцам текущего года.
    App.renderDeltaChart();

    const barsContainer = document.getElementById('statsList');
    const pieChart = document.getElementById('pieChart');
    const pieLegend = document.getElementById('pieLegend');
    const pieCenter = document.getElementById('statTotalPie');

    // 1. Читаем настройки фильтров
    const period = document.getElementById('statPeriod').value;
    const targetCur = document.getElementById('statCurrency').value;
    const includeTransfers = document.getElementById('statIncludeTransfers').checked;
    const includeExpenses = document.getElementById('statIncludeExpenses').checked;
    const includeIncomes = document.getElementById('statIncludeIncomes').checked;

    // 2. Фильтруем операции
    const filteredTx = App.filterStatsTransactions({
        period, includeExpenses, includeIncomes, includeTransfers
    });

    const symbol = App.CURRENCY_SYMBOLS[targetCur];

    // 3. Если нет данных — показываем заглушку
    if (filteredTx.length === 0) {
        barsContainer.innerHTML = '<div class="empty" style="padding:10px; font-size:13px;">Нет данных за выбранный период</div>';
        pieChart.style.background = '#f0f0f5';
        pieLegend.innerHTML = '<div class="empty" style="font-size:13px;">Нет данных</div>';
        document.getElementById('statTotalBars').textContent = '0 ' + App.CURRENCY_SYMBOLS[targetCur];
        pieCenter.innerHTML = `<span>Всего</span><strong>0 ${App.CURRENCY_SYMBOLS[targetCur]}</strong>`;
        return;
    }

    // 4. Группируем по категориям
    const { categories, totalExpense, totalIncome, totalTransfer } =
        App.groupStatsByCategory(filteredTx, targetCur);

    const totalAmount = totalExpense + totalIncome + totalTransfer;

    // 5. Сортируем
    const sortedCats = App.sortStatsCategories(Object.values(categories));

    // 6. Палитра цветов (циклическая)
    const colors = [
        '#ef5350', '#ab47bc', '#5c6bc0', '#29b6f6', '#26a69a',
        '#66bb6a', '#ffca28', '#ff7043', '#8d6e63', '#78909c',
        '#ec407a', '#7e57c2', '#42a5f5', '#26a69a', '#9ccc65' // добавили цветов
    ];

    // 7. Полоски
    barsContainer.innerHTML = App.renderStatsBars(sortedCats, totalAmount, symbol, colors);

    // 8. Круговая диаграмма + легенда
    const { gradient, legendHTML } = App.buildPieChart(sortedCats, totalAmount, symbol, colors);
    pieChart.style.background = gradient;
    pieLegend.innerHTML = legendHTML;

    // 9. Центр круга
    pieCenter.innerHTML = App.buildPieCenter(totalExpense, totalIncome, symbol);

    // 10. Итог для вкладки «По шкалам»
    document.getElementById('statTotalBars').textContent =
        App.buildBarsTotal(totalExpense, totalIncome, includeExpenses, includeIncomes, symbol);
}
