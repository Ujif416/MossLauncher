import { el, icon, asset } from '../ui-utils.js';
import { button } from '../ui/components.js';
import { appState } from '../app-state.js';
import { products } from '../trade-catalog.js';

const categories = ['Все', ...new Set(products.map(row => row.category))];
const featured = ['pet_6', 'hat_5', 'aura_4', 'archon', 'pet_10', 'warp_2', 'hat_1', 'aura_3'];
const assortment = [...featured.map(sku => products.find(row => row.sku === sku)),
  ...products.filter(row => !featured.includes(row.sku))];
const money = n => n.toLocaleString('ru-RU') + ' ₽';
const cover = row => el('img', { className: 'shop-art', alt: '', draggable: 'false',
  src: asset('trade', row.sku + '.png') });
const normalize = s => s.toLowerCase().replaceAll('ё', 'е').trim();
const link = row => 'https://arcanummachina.millida.trade/product/' + row.product +
  '?server=ml9ucry4zxzlhy1xzo5n8m49';

export function shopView(container) {
  let category = 'Все';
  const details = el('dialog', { className: 'shop-modal', 'aria-labelledby': 'trade-item' });
  details.addEventListener('click', e => { if (e.target === details) details.close(); });
  function show(row) {
    const url = link(row);
    const account = appState.state.accounts.find(a => a.uuid === appState.state.selectedAccount);
    const info = el('div', { className: 'shop-help', role: 'status' });
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(url);
        info.textContent = 'Ссылка скопирована. Открой её в браузере с доступом к Millida.';
      } catch {
        const input = el('input', { className: 'input', readonly: true, value: url, 'aria-label': 'Ссылка на товар' });
        info.replaceChildren(input);
        input.select();
      }
    };
    const open = async () => {
      try {
        if (!await window.moss.system.openExternal(url)) throw Error();
        info.textContent = 'Проверь ник, сервер и итоговую цену в браузере.';
      } catch { info.textContent = 'Браузер не открылся. Скопируй ссылку на товар.'; }
    };
    details.replaceChildren(el('div', { className: 'shop-detail' },
      el('button', { type: 'button', className: 'shop-close', 'aria-label': 'Закрыть',
        onClick: () => details.close() }, icon('close')),
      cover(row),
      el('div', { className: 'shop-info' },
        el('div', { className: 'shop-kicker' }, row.category + ' · ' + row.term),
        el('h2', { id: 'trade-item' }, row.name),
        el('p', {}, row.description),
        el('div', { className: 'shop-cost' }, money(row.price)),
        el('div', { className: 'shop-instruction' },
          el('b', {}, 'Arcanum & Machina'),
          el('p', {}, 'Для получения войди на сервер и авторизуйся. На странице Millida укажи ник',
            account ? [' ', el('strong', {}, account.username)] : ' своего персонажа', '.'),
          el('p', {}, 'Для оплаты нужен доступ к Millida. Проверь итоговую цену перед покупкой.')),
        el('div', { className: 'shop-actions' },
          button('Перейти в Millida', { variant: 'primary', iconName: 'external-link', onClick: open }),
          button('Ссылка', { iconName: 'copy', title: 'Скопировать ссылку на товар', onClick: copy })),
        info)));
    details.showModal();
  }

  const grid = el('div', { className: 'shop-grid' });
  const result = el('span', { className: 'shop-count', 'aria-live': 'polite' });
  const search = el('input', { type: 'search', placeholder: 'Найти товар', 'aria-label': 'Поиск товаров',
    onInput: render });
  const order = el('select', { 'aria-label': 'Порядок товаров', onChange: render },
    el('option', { value: 'default' }, 'Подборка'),
    el('option', { value: 'asc' }, 'Сначала дешевле'),
    el('option', { value: 'desc' }, 'Сначала дороже'));
  const filters = el('div', { className: 'shop-filters', role: 'group', 'aria-label': 'Категории товаров' },
    categories.map(label => el('button', { type: 'button', onClick: () => {
      category = label; render();
    } }, label)));
  function render() {
    const term = normalize(search.value);
    const rows = (category === 'Все' ? assortment : products)
      .filter(row => (category === 'Все' || row.category === category) &&
        normalize(row.name + ' ' + row.category + ' ' + row.description).includes(term));
    if (order.value !== 'default') rows.sort((a,b) => (a.price - b.price) * (order.value === 'asc' ? 1 : -1));
    for (const b of filters.children) b.setAttribute('aria-pressed', String(b.textContent === category));
    result.textContent = rows.length + ' из ' + products.length;
    grid.replaceChildren(...rows.map(row => el('button', { type: 'button', className: 'shop-card',
      'data-sku': row.sku, onClick: () => show(row) },
      el('div', { className: 'shop-frame' }, cover(row)),
      el('div', { className: 'shop-caption' },
        el('small', {}, row.category), el('strong', {}, row.name),
        el('div', { className: 'shop-line' }, el('span', {}, money(row.price)), icon('arrow-right'))))));
    if (!rows.length) grid.append(el('div', { className: 'shop-empty' },
      el('h3', {}, 'Товаров не найдено'),
      button('Сбросить фильтры', { onClick: () => { category = 'Все'; search.value = ''; render(); search.focus(); } })));
  }
  container.append(el('div', { className: 'shop-page' },
    el('div', { className: 'shop-top' }, el('h2', {}, 'Магазин'), result,
      el('label', { className: 'shop-search' }, icon('search'), search), order),
    el('section', { className: 'shop-banner' },
      el('div', { className: 'shop-kicker' }, 'Moss Trade'),
      el('h1', {}, 'Arcanum & Machina'),
      el('p', {}, 'Поддержи сервер и выбери свой образ')),
    filters, grid, details));
  render();
  return { unmount() { if (details.open) details.close(); } };
}
