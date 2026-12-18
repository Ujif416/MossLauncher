import { el, icon } from '../ui-utils.js';
import { appState } from '../app-state.js';

function duration(ms) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

const observers = new Set();
let latest;
function publish(value) {
  latest = value;
  for (const draw of observers) draw(value);
}

export function profileClock() {
  const rows = el('div', { className: 'roots-hours' });
  const heading = el('h2', {}, 'Время на серверах');
  const hint = el('p');
  const node = el('section', { className: 'roots-card roots-clock' },
    el('div', { className: 'roots-between' }, heading, el('small')), rows, hint);
  let structure;
  function draw(data) {
    if (!data || data.uuid !== appState.state.selectedAccount) {
      structure = null;
      rows.replaceChildren();
      hint.textContent = data === null ? 'Статистика недоступна' : 'Загружаем статистику…';
      return;
    }
    node.querySelector('small').textContent = appState.state.accounts.find(a => a.uuid === data.uuid)?.username || '';
    const stats = [{ name: 'Все серверы Moss', ...data.online }, ...data.servers];
    if (!structure) {
      rows.append(el('span', {}, 'Сервер'), el('span', {}, 'Текущая сессия'), el('span', {}, 'Всего'));
      structure = stats.map(s => {
        const label = el('b', {}, s.name), session = el('strong'), total = el('strong');
        rows.append(label, session, total);
        return { label, session, total };
      });
    }
    stats.forEach((s, i) => {
      const { label, session, total } = structure[i];
      label.classList.toggle('is-playing', s.running);
      session.classList.toggle('is-playing', s.running);
      session.textContent = duration(s.sessionMs);
      total.textContent = duration(s.totalMs);
    });
    hint.textContent = data.failed ? 'Не удалось сохранить время на диске' :
      'На этом ПК · С момента входа в мир до отключения. Параллельные сессии учитываются в общем итоге один раз.';
  }
  return {
    node,
    start() { observers.add(draw); draw(latest); },
    stop() { observers.delete(draw); },
  };
}

export function mountPlaytime() {
  const session = el('strong'), total = el('strong');
  const bar = el('div', { className: 'game-clock' }, icon('clock'),
    el('span', {}, 'Сессия ', session), el('span', {}, 'Всего ', total));
  document.querySelector('.titlebar__drag').after(bar);
  let selected, busy = false;
  async function refresh() {
    if (busy || !selected || document.hidden) return;
    busy = true;
    try {
      const t = await window.moss.game.playtime();
      if (!t || t.uuid !== selected) return;
      session.textContent = duration(t.sessionMs);
      total.textContent = duration(t.totalMs);
      bar.classList.toggle('is-playing', t.running);
      publish(t);
      bar.title = t.failed ? 'Не удалось сохранить время на диске' :
        'Minecraft • ' + (appState.state.accounts.find(a => a.uuid === selected)?.username || '') +
        ' • С момента запуска игры, включая загрузку и меню. Время на этом устройстве.';
    } catch {
      session.textContent = total.textContent = '—';
      bar.title = 'Не удалось прочитать время игры';
      publish(null);
    } finally { busy = false; }
  }
  function select(state) {
    if (selected === state.selectedAccount) return;
    selected = state.selectedAccount;
    publish(undefined);
    bar.hidden = !selected;
    session.textContent = total.textContent = '—';
    bar.classList.remove('is-playing');
    refresh();
  }
  select(appState.state);
  appState.subscribe(select);
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 1000);
}
