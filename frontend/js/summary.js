/* Виджет сводки (верхняя панель) */
window.App = window.App || {}; // Создание общего объекта для связи скриптов между собой

/** Подсчёт итогов по всем счетам. (вспомогательная функция)
 * Возвращает:
 *   totals           — суммы по валютам (RUB / USD / VND) без кредиток
 *   totalRub         — общая сумма активов в рублях
 *   totalDebtRub     — общий долг по кредиткам в рублях
 *   totalDepositRub  — сумма вкладов в рублях
 * @returns {{totals: {RUB:number, USD:number, VND:number}, totalRub:number, totalDebtRub:number, totalDepositRub:number}}
 */
App.calculateSummaryTotals = function calculateSummaryTotals() {
    const totals = { RUB: 0, USD: 0, VND: 0 };
    let totalRub = 0;
    let totalDebtRub = 0;
    let totalDepositRub = 0;

    App.state.accounts.forEach(a => {
        if (a.type === 'credit') {
            // Кредитки — это долг, не актив
            totalDebtRub += App.toRub(a.balance, a.currency);
        } else {
            totals[a.currency] += a.balance;
            totalRub += App.toRub(a.balance, a.currency);

            if (a.type === 'deposit') {
                totalDepositRub += App.toRub(a.balance, a.currency);
            }
        }
    });

    return { totals, totalRub, totalDebtRub, totalDepositRub };
}

/** HTML для одной карточки сводки. (вспомогательная функция)
 * @param {string} label — заголовок
 * @param {string} value — HTML значения (с классом цвета)
 * @param {string} [subHtml] — HTML подписи снизу
 * @param {string} [cardClass] — дополнительный класс оформления карточки
 * @returns {string}
 */
App.renderSummaryCard = function renderSummaryCard(label, value, valueClass = '', subHtml = '', cardClass = '') {
    return `
    <div class="summary-card ${cardClass}">
      <div class="label">${label}</div>
      <div class="value ${valueClass}">${value}</div>
      ${subHtml ? `<div class="sub">${subHtml}</div>` : ''}
    </div>
  `;
}

/** Отрисовка блока сводки (карточки сверху страницы):
 *   — суммы по валютам;
 *   — долги по кредиткам;
 *   — вклады;
 *   — чистый капитал (активы минус долги).
 * @returns {void}
 */
App.renderSummary = function renderSummary() {
    const { totals, totalRub, totalDebtRub, totalDepositRub } = App.calculateSummaryTotals();
    const netRub = totalRub - totalDebtRub;

    document.getElementById('summary').innerHTML = [
        App.renderSummaryCard('₽ Рубли', `${App.fmtNum(totals.RUB)} ₽`, 'rub', '', 'summary-card--light'),
        App.renderSummaryCard('₫ Донги', `${App.fmtNum(totals.VND)} ₫`, 'vnd',
            `≈ ${App.fmtNum(App.toRub(totals.VND, 'VND'))} ₽`, 'summary-card--light'),
        App.renderSummaryCard('$ Доллары', `${App.fmtNum(totals.USD)} $`, 'usd',
            `≈ ${App.fmtNum(totals.USD * App.state.rates.USD)} ₽`, 'summary-card--light'),
        App.renderSummaryCard('Долги', `−${App.fmtNum(totalDebtRub)} ₽`, 'debt', '', 'summary-card--muted'),
        App.renderSummaryCard('Вклады', `${App.fmtNum(totalDepositRub)} ₽`, 'deposit', '', 'summary-card--muted'),
        App.renderSummaryCard('Чистый капитал', `${App.fmtNum(netRub)} ₽`, 'total', '', 'summary-card--dark')
    ].join('');
}
