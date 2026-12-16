import { decryptEnvelope, importPassphrase, savedKey, sealPassphrase, unsealPassphrase } from './unlock.js';
import { agenda, eligible, issueLinks, issueForPhase, issueForNotice, todoDate } from './todos.js';
import { scheduleId, scheduleVisibility } from './visibility.js';

const $ = (selector) => document.querySelector(selector);
const yen = (n) => new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 }).format(n);
const sourceLabels = { checked: '確認済み', partial: '一部確認', unavailable: '未取得' };
const state = { data: null, visibility: null, tab: 'news', day: null, category: 'すべて', search: '', watchKind: 'すべて', watchFinished: false, newsLimit: 8 };

function displayText(value) {
  return String(value).replaceAll('辿', 'たど').replaceAll('同梱', 'まとめて配送');
}
function labelText(value) {
  return displayText(value).replace(/[、。·｜↗→←:：／]/g, ' ').replace(/\s+/g, ' ').trim();
}
function dateTime(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!match) return value || '未確認';
  const [, year, month, day, hour, minute] = match;
  return `${year}年${Number(month)}月${Number(day)}日${hour ? ` ${Number(hour)}時${minute}分` : ''}`;
}
function monthLabel(value) { return value.replace(/(\d{4})-(\d{2})/, (_, year, month) => `${year}年${Number(month)}月`); }


function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(name === 'className' ? 'class' : name, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== false && child != null) node.append(child instanceof Node ? child : document.createTextNode(['h1', 'h2', 'h3', 'summary', 'button', 'th', 'dt', 'label', 'a'].includes(tag) ? labelText(child) : displayText(child)));
  }
  return node;
}

function link(url, text, className = '') {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return el('span', {}, text);
    return el('a', { href: parsed.href, target: '_blank', rel: 'noopener noreferrer', className }, text);
  } catch { return el('span', {}, text); }
}

function dateLabel(value, full = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return value || '未確認';
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...(full ? { year: 'numeric' } : {}), month: 'long', day: 'numeric',  }).format(new Date(value + 'T00:00:00+09:00'));
}

function pill(text, style = '') { return el('span', { className: `pill ${style}` }, text); }
function sectionTitle(title, side) {
  return el('div', { className: 'section-heading' }, el('h2', {}, title), side);
}
function changeTab(tab) {
  clearMessage();
  state.tab = tab;
  window.history.replaceState(null, '', ['chiikawa', 'todo'].includes(tab) ? '#' + tab : location.pathname);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  $('#page-title').focus({ preventScroll: true });
}
function currentNews() { return state.data.briefings.find((n) => n.date === state.day) || state.data.briefings[0]; }

function navigation() {
  return el('nav', { className: 'navigation', 'aria-label': 'メニュー' },
    ...[['news', 'ニュース'], ['chiikawa', 'ちいかわ'], ...(state.data.todo ? [['todo', 'ToDo']] : []), ['money', '家計'], ['history', '履歴']].map(([id, title]) =>
      el('button', { type: 'button', className: `nav-item ${state.tab === id ? 'active' : ''}`, 'aria-current': state.tab === id ? 'page' : false, onclick: () => changeTab(id) }, title)));
}

function headline() {
  const title = { news: currentNews()?.lead ? 'ITニュース朝刊' : 'ニュース', chiikawa: 'ちいかわ', todo: 'ToDo', money: '家計', history: '履歴' }[state.tab];
  return el('section', { className: 'page-intro' }, el('h1', { id: 'page-title', tabindex: '-1' }, title),
    isScheduleTab() && hiddenButton(),
    state.tab === 'news' && el('span', { className: 'page-date' }, dateLabel(currentNews().date, true)));
}

function jstDay(now = new Date()) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
function watchTime(phase, side) {
  const at = phase[side + '_at'];
  return at ? dateTime(at) : phase[side + '_date'] ? `${dateTime(phase[side + '_date'])} 時刻未発表` : '未発表';
}
function watchStatus(phase, now = new Date()) {
  if (phase.availability !== '未確認') return phase.availability;
  const today = jstDay(now);
  if ((phase.end_at && new Date(phase.end_at) <= now) || (phase.end_date && phase.end_date < today)) return '期間終了';
  if ((phase.start_at && new Date(phase.start_at) > now) || (phase.start_date && phase.start_date > today)) return '開始前';
  if (phase.end_date === today) return '締切日 時刻未発表';
  if (phase.start_at || phase.start_date || phase.end_at || phase.end_date) return '期間内';
  return '日程の確認待ち';
}
const watchEnded = (p) => ['期間終了', '完売', '受付終了', '中止'].includes(watchStatus(p));
function watchPoints(item, now = new Date()) {
  const rows = [];
  for (const phase of item.phases) {
    if (['完売', '受付終了', '中止'].includes(phase.availability)) continue;
    for (const side of ['start', 'end']) {
      const value = phase[side + '_at'] || phase[side + '_date'];
      if (!value) continue;
      if (value.includes('T') ? new Date(value) < now : value < jstDay(now)) continue;
      rows.push({ item, phase, side, value, when: new Date(value.includes('T') ? value : value + 'T00:00:00+09:00').getTime(), label: side === 'end' ? (phase.kind === '開催' ? '終了' : '締切') : phase.kind === '当落発表' ? '発表' : '開始' });
    }
  }
  return rows;
}

function nextWatchPoint(item, phases = item.phases) {
  return watchPoints({ ...item, phases }).sort((a, b) => {
    const rank = (point) => ['開催', '発送'].includes(point.phase.kind) ? 1 : 0;
    return rank(a) - rank(b) || a.when - b.when;
  })[0];
}

function shortWatchTime(point) {
  const day = point.value.slice(0, 10);
  const today = jstDay();
  const tomorrow = jstDay(new Date(Date.now() + 86400000));
  const label = day === today ? '今日' : day === tomorrow ? '明日' : dateLabel(day, !day.startsWith(today.slice(0, 4)));
  return point.value.includes('T') ? `${label} ${Number(point.value.slice(11, 13))}時${point.value.slice(14, 16)}分` : `${label} 時刻未発表`;
}

export function watchCalendar(item, phase, now = new Date()) {
  const escape = (s) => displayText(s).replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll(';', '\\;').replaceAll(',', '\\,');
  const utc = (s) => new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Personal Journal//Chiikawa Watch//JA', 'CALSCALE:GREGORIAN'];
  for (const point of watchPoints({ ...item, phases: [phase] }, now)) {
    lines.push('BEGIN:VEVENT', `UID:${item.id}-${phase.id}-${point.side}@personal-ledger.local`, `DTSTAMP:${utc(now)}`, `SUMMARY:${escape(item.title + ' ' + phase.label + ' ' + point.label)}`);
    if (point.value.includes('T')) {
      lines.push(`DTSTART:${utc(point.value)}`, `DTEND:${utc(new Date(new Date(point.value).getTime() + 60000))}`, 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${escape(phase.label + ' ' + point.label)}`, 'END:VALARM');
    } else {
      const next = new Date(point.value + 'T00:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${point.value.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replaceAll('-', '')}`);
    }
    lines.push(`DESCRIPTION:${escape([phase.kind + ' ' + phase.purpose, phase.note, '時刻未発表の日付は終日の予定です。最新条件は公式で再確認してください。', ...item.requirements].join('\n'))}`, `URL:${phase.url || item.url}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map((line) => {
    const parts = []; let chunk = '';
    for (const char of line) { if (new TextEncoder().encode(chunk + char).length > 70) { parts.push(chunk); chunk = ' '; } chunk += char; }
    parts.push(chunk); return parts.join('\r\n');
  }).join('\r\n') + '\r\n';
}

function downloadCalendar(item, phase) {
  const url = URL.createObjectURL(new Blob([watchCalendar(item, phase)], { type: 'text/calendar;charset=utf-8' }));
  const anchor = el('a', { href: url, download: `chiikawa-${item.id}-${phase.id}.ics` });
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function todoLinks() {
  return issueLinks(state.data.todo.repository, state.data.todo.issue);
}

function phaseLink(item, phase) {
  if (!state.data.todo || !eligible(phase) || watchEnded(phase)) return null;
  const url = issueForPhase(todoLinks(), item, phase);
  return link(url, 'ToDoを作る', 'source-link');
}

const scheduleMessage = $('#schedule-message');
let messageTimer;

function clearMessage() {
  clearTimeout(messageTimer);
  scheduleMessage.hidden = true;
  scheduleMessage.replaceChildren();
}

function message(text, undo) {
  clearMessage();
  scheduleMessage.replaceChildren(el('span', {}, text));
  if (undo) scheduleMessage.append(el('button', { type: 'button', onclick: undo }, '元に戻す'));
  scheduleMessage.hidden = false;
  messageTimer = setTimeout(clearMessage, 7000);
}

function isScheduleTab() {
  return state.tab === 'chiikawa' || state.tab === 'todo';
}

function refreshSchedule() {
  const left = $('.filters')?.scrollLeft;
  const top = window.scrollY;
  render();
  if (left != null && $('.filters')) $('.filters').scrollLeft = left;
  window.scrollTo({ top, behavior: 'instant' });
}

function hideButton(item, phase) {
  const id = scheduleId(item, phase);
  const all = !phase && item.phases?.length > 1;
  return el('button', {
    type: 'button', className: 'schedule-hide', title: all ? 'この企画の全日程を非表示' : 'この予定を非表示',
    onclick: () => {
      closeDetail();
      const saved = state.visibility.set(id, true);
      refreshSchedule();
      message(saved ? (all ? '全日程を非表示にしました' : '予定を非表示にしました') : 'この画面でのみ非表示にしました', () => {
        const restored = state.visibility.set(id, false);
        clearMessage();
        refreshSchedule();
        if (!restored) message('表示の変更を保存できませんでした');
      });
    }
  }, '非表示');
}

function hiddenButton() {
  const count = state.visibility?.hiddenRows().length;
  if (!count) return null;
  return el('button', { type: 'button', className: 'hidden-schedules', 'aria-haspopup': 'dialog',
    'aria-controls': 'reading-dialog', onclick: event => {
      const heading = el('h2', { id: 'detail-title' }, '非表示の予定');
      const list = el('div', { className: 'hidden-list' });
      const body = el('div', { className: 'detail-body', tabindex: '0' },
        el('p', { className: 'fine-print' }, 'このブラウザのちいかわとToDoに反映されます。GitHubのチェックリストは変わりません。'), list);
      const update = () => {
        const rows = state.visibility.hiddenRows();
        list.replaceChildren(...rows.map(({ item, phase, id }, index) => {
          const info = [item.venue, phase?.label || (item.phases?.length > 1 ? '全日程' : '')].filter(Boolean);
          const restore = el('button', { type: 'button', className: 'reading-toggle', onclick: () => {
            const saved = state.visibility.set(id, false);
            refreshSchedule();
            update();
            const buttons = list.querySelectorAll('button');
            if (buttons.length) {
              buttons[Math.min(index, buttons.length - 1)].focus({ preventScroll: true });
            } else {
              closeDetail();
              $('#page-title').focus({ preventScroll: true });
            }
            if (!saved) message('表示の変更を保存できませんでした');
          } }, '表示に戻す');
          return el('div', { className: 'hidden-row' },
            el('div', {}, el('h3', {}, item.title), info.length > 0 && el('p', { className: 'fine-print' }, info.join('　'))), restore);
        }));
      };
      update();
      openDialog(event.currentTarget, heading, body);
    } }, '非表示の予定 ' + count + '件');
}

window.addEventListener('storage', event => {
  if (!state.visibility?.sync(event) || !isScheduleTab()) return;
  clearMessage();
  closeDetail();
  refreshSchedule();
});

function todoView() {
  const links = todoLinks();
  const data = state.visibility?.visible();
  const rows = agenda(data?.items || []);
  const groups = [];
  let day;
  for (const row of rows) {
    if (day !== row.day) {
      day = row.day;
      groups.push(el('h2', { className: 'todo-day' }, dateLabel(day)));
    }
    const extra = !row.deadline && row.end ? '　締切 ' + todoDate(row.end) : '';
    groups.push(el('article', { className: 'todo-row' },
      el('div', {}, el('p', { className: 'todo-when' }, row.time + ' ' + row.label + extra),
        el('h3', {}, row.heading), el('p', { className: 'fine-print' }, row.item.summary)),
      el('div', { className: 'todo-links' }, link(row.source, '公式案内', 'source-link'), phaseLink(row.item, row.phase),
        hideButton(row.item, row.phase))));
  }
  return el('section', { className: 'todo-content' },
    el('div', { className: 'todo-links' }, link(links.board, 'チェックリストを開く', 'secondary-button'),
      link(links.open, '未完了', 'source-link'), link(links.closed, '完了', 'source-link'),
      link(links.create, '手続きを追加', 'source-link')),
    el('p', { className: 'fine-print' }, 'チェックと完了はGitHubで記録します。個別のToDoは作成画面で登録してください。'),
    data && el('p', { className: 'fine-print' }, '申込候補の最終確認 ' + dateTime(data.as_of)),
    groups.length ? groups : el('p', { className: 'empty-state' }, '今日と明日に表示する予定はありません。'),
    el('button', { className: 'text-button', type: 'button', onclick: () => changeTab('chiikawa') }, 'ほかの日の予定を見る'));
}

const detailDialog = $('#reading-dialog');

function closeDetail() {
  if (detailDialog.open) detailDialog.close();
  detailDialog.replaceChildren();
}

// The dialog has no padding. Only a press and release on the backdrop dismiss it.
let pressedBackdrop = false;
detailDialog.addEventListener('pointerdown', event => { pressedBackdrop = event.target === detailDialog; });
detailDialog.addEventListener('click', event => {
  if (pressedBackdrop && event.target === detailDialog) closeDetail();
  pressedBackdrop = false;
});
detailDialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeDetail();
});

function openDialog(trigger, left, body) {
  clearMessage();
  // Return focus to the trigger on dismissal, including browsers that do not focus tapped buttons.
  trigger.focus({ preventScroll: true });
  const close = el('button', { type: 'button', className: 'reading-toggle', autofocus: true, onclick: closeDetail }, '閉じる');
  detailDialog.replaceChildren(el('div', { className: 'detail-toolbar' }, left, close), body);
  detailDialog.showModal();
}

function detailButton(item, sourceLabel, renderContent) {
  return el('button', {
    type: 'button', className: 'reading-toggle', 'aria-haspopup': 'dialog', 'aria-controls': 'reading-dialog',
    onclick: event => openDialog(event.currentTarget, link(item.url, sourceLabel, 'source-link'),
      el('div', { className: 'detail-body', tabindex: '0' }, el('h2', { id: 'detail-title' }, item.title), renderContent()))
  }, '詳細');
}

function watchCard(item) {
  const phases = state.watchKind === 'すべて' ? item.phases : item.phases.filter((phase) => phase.kind === state.watchKind);
  const next = nextWatchPoint(item, phases);
  const nextAction = next ? el('div', { className: 'watch-next' },
    el('span', {}, `${next.phase.label} ${next.label}`), el('strong', {}, shortWatchTime(next))) :
    el('div', { className: 'watch-next' }, pill(watchStatus(phases[0])));
  return el('article', { className: 'watch-card panel' },
    watchMeta(item), el('h2', {}, item.title), el('p', { className: 'article-preview' }, item.summary), nextAction,
    el('div', { className: 'article-actions' },
      detailButton(item, '公式案内を開く', () => watchDetails(item, phases)), link(item.url, '公式案内', 'source-link'), hideButton(item)));
}

function watchMeta(item) {
  return el('div', { className: 'article-meta' }, el('span', {}, item.seller), el('span', {}, item.venue));
}

function watchDetails(item, phases) {
  return el('div', { className: 'watch-content-body' }, watchMeta(item), el('p', { className: 'article-summary' }, item.summary),
    el('div', { className: 'watch-phases' }, ...phases.map((phase) => {
      const urgent = watchPoints({ ...item, phases: [phase] }).filter((point) => point.value.includes('T') && point.when - Date.now() <= 86400000).sort((a, b) => a.when - b.when)[0];
      const status = urgent ? (urgent.side === 'end' ? '締切間近' : phase.kind === '当落発表' ? '発表間近' : '開始間近') : watchStatus(phase);
      return el('section', { className: `watch-phase ${watchEnded(phase) ? 'ended-phase' : ''}` },
        el('div', { className: 'watch-phase-heading' }, el('h3', {}, phase.label), pill(status)),
        el('p', { className: 'watch-kind' }, phase.purpose),
        el('dl', { className: 'watch-dates' }, el('dt', {}, phase.kind === '当落発表' ? '発表' : '開始'), el('dd', {}, watchTime(phase, 'start')),
          phase.kind !== '当落発表' && [el('dt', {}, phase.kind === '開催' ? '終了' : '締切'), el('dd', {}, watchTime(phase, 'end'))]),
        phase.note && el('p', { className: 'fine-print' }, phase.note),
        el('div', { className: 'watch-phase-actions' }, phase.url && phase.url !== item.url && link(phase.url, '申込先', 'source-link'),
          phaseLink(item, phase),
          watchPoints({ ...item, phases: [phase] }).length > 0 && el('button', { className: 'text-button', type: 'button', onclick: () => downloadCalendar(item, phase) }, '予定を保存'),
          hideButton(item, phase)));
    })),
    item.requirements.length > 0 && el('div', { className: 'watch-requirements' }, el('h3', {}, '申込条件'), el('ul', {}, ...item.requirements.map((text) => el('li', {}, text)))),
    item.notes.length > 0 && el('p', { className: 'fine-print watch-notes' }, item.notes.join(' ')),
    item.checked_at !== state.data.chiikawa.as_of && el('p', { className: 'fine-print' }, `確認 ${dateTime(item.checked_at)}`),
    item.sources.some(source => source.url !== item.url) && el('div', { className: 'discovery-links' },
      ...item.sources.filter(source => source.url !== item.url).map(source => link(source.url, source.label))));
}

function renderWatchItems() {
  const items = state.visibility.visible().items.filter((item) => item.phases.some((p) => (state.watchKind === 'すべて' || p.kind === state.watchKind) && (state.watchFinished || !watchEnded(p))));
  const priority = (item) => {
    const next = nextWatchPoint(item);
    return { rank: next && !['開催', '発送'].includes(next.phase.kind) ? 0 : 1, when: next?.when ?? Infinity };
  };
  items.sort((a, b) => priority(a).rank - priority(b).rank || priority(a).when - priority(b).when || a.title.localeCompare(b.title, 'ja'));
  $('#watch-list').replaceChildren(...(items.length ? items.map(watchCard) : [el('p', { className: 'empty-state' }, 'この条件で表示する予定はありません。')]));
  $('#watch-count').textContent = `${items.length}件`;
  for (const button of document.querySelectorAll('.watch-filter')) {
    const active = button.dataset.kind === state.watchKind; button.classList.toggle('selected', active); button.setAttribute('aria-pressed', String(active));
  }
}

function chiikawaView() {
  const data = state.visibility?.visible();
  if (!data) return el('p', { className: 'empty-state' }, '収集結果はまだありません。');
  const now = new Date();
  return el('div', { className: 'watch-content' },
    el('div', { className: 'collection-meta' }, el('span', {}, `最終確認 ${dateTime(data.as_of)}`), el('span', {}, '全国対象'), el('span', {}, '毎朝8時に収集')),
    (now - new Date(data.as_of) > 30 * 3600000) && el('p', { className: 'watch-stale' }, '前回の確認から30時間以上経過しています。受付状況は公式ページで確認してください。'),
    el('div', { className: 'news-toolbar' }, el('span', { className: 'count', id: 'watch-count', role: 'status' }),
      el('label', { className: 'watch-finished' }, el('input', { type: 'checkbox', checked: state.watchFinished, onchange: (event) => { state.watchFinished = event.target.checked; renderWatchItems(); } }), '終了した案件も表示')),
    el('div', { className: 'filters' }, ...['すべて', ...new Set(state.data.chiikawa.items.flatMap((item) => item.phases.map((phase) => phase.kind)))].map((kind) => el('button', { type: 'button', className: 'filter watch-filter', 'data-kind': kind, onclick: () => { state.watchKind = kind; renderWatchItems(); } }, kind))),
    el('div', { id: 'watch-list', className: 'watch-grid' }),
    data.candidates.length > 0 && el('section', { className: 'panel watch-candidates' }, sectionTitle('確認待ち'),
      ...data.candidates.map(candidate => el('div', { className: 'watch-candidate' },
        el('div', { className: 'candidate-heading' }, el('h3', {}, link(candidate.url, candidate.title)), hideButton(candidate)),
        el('p', { className: 'fine-print' }, candidate.reason)))),
    el('details', { className: 'panel watch-sources' }, el('summary', {}, '収集範囲'),
      el('p', { className: 'fine-print' }, '残枠や在庫は公式ページで確認してください。'),
      ...data.source_checks.map((source) => el('details', { className: 'source-detail' }, el('summary', {}, link(source.url, source.name), pill(sourceLabels[source.status])), el('p', { className: 'fine-print' }, source.note)))));
}

function categoryLabel(value) {
  return { 'AI・開発': 'AI開発', 'クラウド・開発基盤': '開発基盤', 'セキュリティ・障害': 'セキュリティと障害', '家計・制度': '家計と制度' }[value] || value;
}
function newsMeta(item, group) {
  const category = categoryLabel(item.category);
  return el('div', { className: 'article-meta' }, category !== group && el('span', { className: 'article-category' }, category),
    el('span', {}, `${item.date_label || '発表'} ${dateLabel(item.published)}`));
}

function reactionText(discovery, full = false) {
  const { source, metrics, checked_at } = discovery;
  const units = { points: '点', score: '点', likes: 'いいね', comments: source === 'X' ? '件の返信' : '件のコメント', bookmarks: '件のブックマーク', reposts: '件のリポスト' };
  const counts = Object.entries(metrics).map(([key, count]) => count.toLocaleString('ja-JP') + units[key]);
  const origin = source === 'はてなブックマーク' ? 'はてな' : source;
  if (!full) return `${origin} ${counts[0]}`;
  return `${origin} ${counts.join('  ')}  ${dateTime(checked_at)}確認`;
}

function articleCard(item, group) {
  const reaction = item.discoveries?.find((row) => row.metrics);
  const meta = newsMeta(item, group);
  if (reaction || item.priority) meta.append(el('span', {}, reaction ? reactionText(reaction) : item.priority));
  return el('article', { className: 'news-card' },
    meta, el(group ? 'h3' : 'h2', {}, item.title), el('p', { className: 'article-preview' }, item.summary),
    el('div', { className: 'article-actions' }, el('span', { className: 'article-publisher' }, item.publisher),
      detailButton(item, '原文を開く', () => articleDetails(item)), link(item.url, '原文', 'source-link')));
}

function articleDetails(item) {
  const meta = newsMeta(item);
  meta.append(el('span', {}, item.publisher));
  const content = el('div', { className: 'article-content' }, meta, el('p', { className: 'article-summary' }, item.summary));
  if (item.details?.length) content.append(el('dl', { className: 'change-list' },
    ...item.details.map((row) => el('div', {}, el('dt', {}, row.label), el('dd', {}, row.text)))));
  if (item.relevance || item.action || item.older_reason) content.append(el('div', { className: 'article-notes' },
    item.relevance && el('p', {}, item.relevance), item.action && el('p', {}, item.action), item.older_reason && el('p', {}, item.older_reason)));
  if (state.data.todo && item.category === '家計・制度') {
    content.append(link(issueForNotice(todoLinks(), item), 'ToDoを作る', 'source-link'));
  }
  if (item.sources?.length) content.append(el('div', { className: 'discovery-links' },
    ...item.sources.map((row) => link(row.url, row.label))));
  const reactions = item.discoveries?.filter((row) => row.metrics) || [];
  if (reactions.length) content.append(el('div', { className: 'reaction-links' },
    ...reactions.map((row) => link(row.url, reactionText(row, true), 'source-link'))));
  const discussions = item.discoveries?.filter((source) => !source.metrics && source.url !== item.url) || [];
  if (discussions.length) content.append(el('div', { className: 'discovery-links' }, el('span', {}, '関連情報'), ...discussions.map((source) => link(source.url, `${source.source}${source.access === 'search_only' ? ' 検索結果' : ''}`))));
  return content;
}

function renderArticles() {
  const query = state.search.toLocaleLowerCase('ja');
  const news = currentNews();
  const picks = news.featured_count || 0;
  const extra = state.category === 'ほかの記事';
  const all = state.category === 'すべて';
  const pool = extra ? news.supplement : state.category === '注目' ? news.items.slice(0, picks) : news.items;
  const items = pool.filter((item) => {
    if (pool === news.items && !all && item.category !== state.category) return false;
    const terms = [item.title, item.summary, item.publisher, item.category, ...(item.details || []).flatMap((row) => [row.label, row.text]),
      ...(item.sources || []).map((row) => row.label), ...(item.discoveries || []).map((row) => row.source)];
    return terms.join(' ').toLocaleLowerCase('ja').includes(query);
  });
  const firstPage = !news.lead && picks && !query && all && state.newsLimit === 8;
  const visible = news.lead && !extra ? items : items.slice(0, firstPage ? picks : state.newsLimit);
  const grouped = news.lead && all && !query;
  const household = items.filter((item) => item.category === '家計・制度').length;
  $('#result-count').textContent = grouped ? `IT ${items.length - household}件${household ? '　家計と制度 ' + household + '件' : ''}`
    : firstPage ? `全${items.length}件のうち おすすめ${picks}件` : `${items.length}件`;
  const cards = [];
  if (grouped) {
    const groups = new Map();
    visible.forEach((item, index) => {
      const key = index < picks ? '今日の注目' : categoryLabel(item.category);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    for (const [name, rows] of groups) {
      cards.push(el('h2', { className: 'news-section' }, name));
      for (const item of rows) cards.push(articleCard(item, name));
    }
  } else cards.push(...visible.map((item) => articleCard(item)));
  $('#news-list').replaceChildren(...(cards.length ? cards : [el('p', { className: 'empty-state' }, '該当する記事はありません。')]));
  const remaining = items.length - visible.length;
  $('#load-more').hidden = remaining === 0;
  $('#load-more').textContent = `次の${Math.min(remaining, 8)}件を表示`;
  $('#load-more').onclick = () => { state.newsLimit = visible.length + 8; renderArticles(); };
  for (const button of document.querySelectorAll('.filter[data-category]')) {
    const active = button.dataset.category === state.category;
    button.classList.toggle('selected', active); button.setAttribute('aria-pressed', String(active));
  }
}

function coverageCard(news) {
  return el('details', { className: 'panel coverage-card' }, el('summary', {}, '収集範囲'),
    el('p', { className: 'fine-print' }, '公開情報を確認した範囲です。全投稿を調べたものではありません。'),
    news.lead && news.research_note && el('p', { className: 'fine-print' }, news.research_note),
    ...news.source_checks.map((source) => el('details', { className: 'source-detail' },
      el('summary', {}, el('span', {}, source.source), pill(sourceLabels[source.status])),
      el('p', { className: 'fine-print' }, source.note), el('div', { className: 'source-urls' }, ...source.urls.map((url, index) => link(url, `確認先 ${index + 1}`))))));
}

function newsView() {
  const news = currentNews();
  const categories = ['すべて', ...new Set(news.items.map((item) => item.category))];
  const search = el('input', { id: 'news-search', type: 'search', placeholder: '記事を検索', 'aria-label': '記事を検索', autocomplete: 'off', oninput: (event) => { state.search = event.target.value; state.newsLimit = 8; renderArticles(); } });
  search.value = state.search;
  if (news.lead) {
    if (news.featured_count) categories.splice(1, 0, '注目');
    if (news.supplement?.length) categories.push('ほかの記事');
    const selector = el('select', { 'aria-label': '記事の分類', className: 'edition-filter', onchange: (event) => {
      state.category = event.target.value; state.newsLimit = 8; renderArticles();
    } }, ...categories.map((name) => el('option', { value: name },
      name === '注目' ? `今日の注目 ${news.featured_count}件` : name === 'ほかの記事' ? `ほかの記事 ${news.supplement.length}件` : categoryLabel(name))));
    selector.value = state.category;
    return el('section', { className: 'news-column edition', 'aria-label': '記事一覧' },
      el('p', { className: 'edition-lead' }, news.lead),
      el('div', { className: 'news-toolbar' }, selector, search),
      el('span', { id: 'result-count', className: 'count', role: 'status' }),
      el('div', { id: 'news-list', className: 'news-list' }),
      el('button', { id: 'load-more', className: 'secondary-button load-more', type: 'button' }), coverageCard(news));
  }
  return el('section', { className: 'news-column', 'aria-label': '記事一覧' },
    el('div', { className: 'news-toolbar' }, el('span', { id: 'result-count', className: 'count', role: 'status' }), search),
    el('div', { className: 'filters', 'aria-label': '分類' }, ...categories.map((name) => el('button', { type: 'button', className: 'filter', 'data-category': name, onclick: () => { state.category = name; state.newsLimit = 8; renderArticles(); } }, categoryLabel(name)))),
    el('div', { id: 'news-list', className: 'news-list' }), el('button', { id: 'load-more', className: 'secondary-button load-more', type: 'button' }), coverageCard(news));
}

function moneyView() {
  const f = state.data.finance;
  if (!f) return el('p', { className: 'empty-state' }, '家計の共有用集計はまだありません。');
  const amount = (value) => el('strong', { className: `money-value ${value < 0 ? 'negative' : ''}` }, yen(value));
  const cards = el('div', { className: 'money-metrics' },
    ...f.balances.map((b) => el('section', { className: 'metric balance-metric' }, el('p', {}, `${b.name}の記録残高`), amount(b.amount), el('small', {}, `${dateTime(b.as_of)} 時点`))),
    ...[['記録分の入金', f.summary.income], ['記録分の出金', -f.summary.expense]].map(([label, value]) => el('section', { className: 'metric' }, el('p', {}, label), f.actual_count ? amount(value) : el('strong', {}, '未集計'))));
  const schedule = el('section', { className: 'panel' }, sectionTitle('支払予定', pill(`${f.payments.length}件`)),
    el('div', { className: 'payments' }, ...f.payments.map((p) => el('div', { className: 'payment-row' },
      el('div', { className: 'payment-date' }, el('strong', {}, p.day.slice(8)), el('small', {}, monthLabel(p.day.slice(0, 7)))),
      el('div', { className: 'payment-name' }, el('h3', {}, p.name), el('span', {}, p.kind), p.provisional && pill('請求未確定', 'partial')),
      el('strong', { className: 'payment-amount' }, yen(p.amount))))));
  const forecast = f.cashflow && el('section', { className: 'panel' }, sectionTitle('条件付きの資金繰り'),
    el('p', { className: 'fine-print' }, `基準日 ${dateTime(f.cashflow.as_of)}。${f.cashflow.note}`),
    el('div', { className: 'table-wrap' }, el('table', { className: 'forecast-table' },
      el('thead', {}, el('tr', {}, ...['対象月', '条件付き月末残高', '支出が増えた場合'].map((s) => el('th', { scope: 'col' }, s)))),
      el('tbody', {}, ...f.cashflow.rows.map((r) => el('tr', {}, el('th', { scope: 'row' }, monthLabel(r.month)), el('td', {}, amount(r.planned_end)), el('td', {}, amount(r.higher_spending_end))))))),
    el('div', { className: 'conditions' }, el('h3', { className: 'small-heading' }, '試算の条件'), el('ul', {}, ...f.cashflow.conditions.map((s) => el('li', {}, s)))),
    f.cashflow.reported_payments?.length > 0 && el('details', { className: 'article-details' }, el('summary', {}, '原本未確認の支払額'), ...f.cashflow.reported_payments.map((p) => el('p', {}, `${monthLabel(p.month)} ${p.name} ${yen(p.amount)} ${p.status}`))));
  const maximum = Math.max(1, ...f.spending_by_category.map((c) => Math.abs(c.amount)));
  const categories = el('section', { className: 'panel' }, sectionTitle('記録分の支出内訳'),
    el('p', { className: 'fine-print' }, `記録済みの明細 ${f.actual_count}件`),
    ...f.spending_by_category.map((c) => el('div', { className: 'category-row' }, el('span', {}, c.category), el('strong', {}, yen(Math.abs(c.amount))), el('progress', { value: Math.abs(c.amount), max: maximum, 'aria-label': `${c.category} ${yen(Math.abs(c.amount))}` }))));
  const coverage = el('section', { className: 'panel' }, sectionTitle('明細の取得状況'),
    el('p', { className: 'fine-print' }, '最新日まで全件取得できているという意味ではありません。明細がない月の支出は未集計です。'),
    ...f.coverage.map((c) => el('div', { className: 'coverage-row' }, el('strong', {}, c.name), el('span', {}, `利用日 ${c.last_usage || '未取得'}`), el('span', {}, `支払日 ${c.last_payment || '未取得'}`), pill(c.month_count ? `対象月 ${c.month_count}件` : '対象月は未集計', c.month_count ? 'checked' : 'partial'))));
  return el('div', { className: 'money-content' }, el('div', { className: 'collection-meta' }, el('span', {}, `対象月 ${monthLabel(f.month)}`), el('span', {}, '支払日基準'), el('span', {}, `集計 ${dateTime(f.generated_at)}`)), cards,
    el('p', { className: 'fine-print' }, '残高は記録時点の金額です。記録後の入出金や未取得の明細は含みません。'),
    el('div', { className: 'money-grid' }, el('div', { className: 'panel-stack' }, schedule, forecast), el('div', { className: 'panel-stack' }, categories, coverage)));
}

function historyView() {
  return el('section', { className: 'archive-grid', 'aria-label': '収集日の一覧' }, ...state.data.briefings.map((news) =>
    el('article', { className: 'archive-card' }, el('h2', {}, dateLabel(news.date, true)), el('p', {}, `${news.items.length}件`),
      el('button', { type: 'button', className: 'secondary-button', onclick: () => { state.day = news.date; state.category = 'すべて'; state.search = ''; state.newsLimit = 8; changeTab('news'); } }, '記事を表示'))));
}

function render() {
  const views = { news: newsView, chiikawa: chiikawaView, todo: todoView, money: moneyView, history: historyView };
  $('#app').replaceChildren(navigation(), headline(), views[state.tab]());
  if (state.tab === 'news') renderArticles();
  if (state.tab === 'chiikawa' && state.data.chiikawa) renderWatchItems();
}

const form = $('#unlock-form');
const input = $('#passphrase');
const remember = $('#remember');
const rememberOption = remember.closest('label');
const submit = $('#unlock');
const status = $('#gate-status');
const lockButton = $('#lock');
const locks = typeof BroadcastChannel === 'function' ? new BroadcastChannel('personal-ledger-site:lock') : null;
// A lock in another tab also cancels an unlock that is waiting on the network.
let generation = 0;
let hasSavedKey = false;

function showGate() {
  generation++;
  closeDetail();
  clearMessage();
  state.visibility = null;
  state.data = null; state.day = null; state.search = ''; state.category = 'すべて'; state.newsLimit = 8;
  state.watchKind = 'すべて'; state.watchFinished = false;
  $('#app').replaceChildren(); $('#app').hidden = true; lockButton.hidden = true; $('#gate').hidden = false;
  $('#save-status').textContent = ''; status.textContent = '';
  input.value = ''; remember.checked = false;
  form.hidden = false; submit.disabled = false;
  window.scrollTo({ top: 0, behavior: 'instant' });
}

async function forgetKey() {
  try {
    await savedKey.clear();
    hasSavedKey = false;
    return true;
  } catch {
    return false;
  }
}

const clearError = '保存したキーを削除できませんでした。ブラウザのサイトデータを消してください。';
lockButton.addEventListener('click', async () => {
  showGate();
  submit.disabled = true;
  // A second tab might have saved a key since this tab was opened.
  const cleared = rememberOption.hidden && !hasSavedKey || await forgetKey();
  locks?.postMessage('lock');
  status.textContent = cleared ? '' : clearError;
  submit.disabled = false;
  input.focus();
});
if (locks) locks.onmessage = ({ data }) => {
  if (data === 'lock') {
    hasSavedKey = false;
    showGate();
  }
};

async function fetchEnvelope() {
  const response = await fetch('./data.enc.json', { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('network');
  return response.json();
}

async function unlock(automatic) {
  if (submit.disabled) return;
  const attempt = ++generation;
  const save = !automatic && remember.checked;
  submit.disabled = true;
  form.hidden = automatic;
  status.textContent = '確認中';
  let bytes;
  try {
    let record;
    if (automatic) {
      try {
        record = await savedKey.read();
      } catch {
        if (attempt !== generation) return;
        rememberOption.hidden = true;
        status.textContent = 'このブラウザでは自動で開く設定を利用できません。';
        return;
      }
      if (attempt !== generation) return;
      rememberOption.hidden = false;
      hasSavedKey = Boolean(record);
      if (!record) { status.textContent = ''; return; }
    } else {
      bytes = new TextEncoder().encode(input.value.trim());
      input.value = '';
    }

    // A failed download should never discard the device's saved key.
    let envelope;
    try {
      envelope = await fetchEnvelope();
    } catch {
      if (attempt === generation) {
        status.textContent = 'データを取得できませんでした。通信状態を確認して再読み込みしてください。';
        lockButton.hidden = !hasSavedKey;
      }
      return;
    }
    if (attempt !== generation) return;

    let data, material;
    try {
      material = automatic ? await unsealPassphrase(record) : await importPassphrase(bytes);
      data = await decryptEnvelope(envelope, material);
    } catch {
      if (attempt !== generation) return;
      if (automatic) {
        status.textContent = await forgetKey() ? '保存したキーでは開けません。閲覧キーを入力してください。' : clearError;
      } else {
        status.textContent = '開けませんでした。閲覧キーを確認してください。';
      }
      return;
    }
    if (attempt !== generation) return;
    if (save) {
      try {
        const sealed = await sealPassphrase(bytes);
        if (attempt !== generation) return;
        await savedKey.write(sealed);
        hasSavedKey = true;
      } catch {
        $('#save-status').textContent = 'キーを保存できませんでした。次回も入力が必要です。';
      }
    } else if (!automatic && hasSavedKey && !await forgetKey()) {
      $('#save-status').textContent = clearError;
    }
    if (attempt !== generation) return;
    const visibility = data.chiikawa ? await scheduleVisibility(data.chiikawa, material) : null;
    if (attempt !== generation) return;
    state.visibility = visibility;
    state.data = data;
    state.day = data.briefings[0].date;
    state.tab = location.hash === '#todo' && data.todo ? 'todo' : location.hash === '#chiikawa' ? 'chiikawa' : 'news';
    render();
    input.value = ''; status.textContent = '';
    $('#gate').hidden = true; $('#app').hidden = false; lockButton.hidden = false;
    $('#page-title').focus({ preventScroll: true });
  } catch {
    showGate();
    status.textContent = '表示できませんでした。再読み込みしてください。';
  } finally {
    bytes?.fill(0);
    if (attempt === generation) {
      form.hidden = false;
      submit.disabled = false;
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!globalThis.crypto?.subtle) { status.textContent = 'HTTPSで開いてください。'; return; }
  unlock(false);
});

// Discard the decrypted view before the browser snapshots a page for Back/Forward.
window.addEventListener('pagehide', (event) => { if (event.persisted) showGate(); });
window.addEventListener('pageshow', (event) => { if (event.persisted) unlock(true); });
if (globalThis.crypto?.subtle) unlock(true);
