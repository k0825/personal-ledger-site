const $ = (selector) => document.querySelector(selector);
const yen = (n) => new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 }).format(n);
const sourceLabels = { checked: '確認済み', partial: '一部確認', unavailable: '未取得' };
const state = { data: null, tab: 'news', day: null, category: 'すべて', search: '', watchKind: 'すべて', watchFinished: false };
let busy = false;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(name === 'className' ? 'class' : name, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== false && child != null) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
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
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...(full ? { year: 'numeric' } : {}), month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(value + 'T00:00:00+09:00'));
}

function pill(text, style = '') { return el('span', { className: `pill ${style}` }, text); }
function sectionTitle(kicker, title, side) {
  return el('div', { className: 'section-heading' }, el('div', {}, el('p', { className: 'eyebrow' }, kicker), el('h2', {}, title)), side);
}
function changeTab(tab) {
  state.tab = tab;
  window.history.replaceState(null, '', tab === 'chiikawa' ? '#chiikawa' : location.pathname);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  $('#page-title').focus({ preventScroll: true });
}
function currentNews() { return state.data.briefings.find((n) => n.date === state.day) || state.data.briefings[0]; }

function navigation() {
  return el('nav', { className: 'navigation', 'aria-label': '手帖のメニュー' },
    ...[['news', '01', '今日の情報'], ['chiikawa', '02', 'ちいかわ'], ['money', '03', 'お金'], ['history', '04', '履歴']].map(([id, number, title]) =>
      el('button', { type: 'button', className: `nav-item ${state.tab === id ? 'active' : ''}`, 'aria-current': state.tab === id ? 'page' : false, onclick: () => changeTab(id) }, el('span', { className: 'nav-number', 'aria-hidden': 'true' }, number), title)));
}

function headline() {
  const titles = { news: ['DAILY BRIEFING', '今日の気になること。', '新しい発見を、日々の余白に。'], chiikawa: ['CHIIKAWA WATCH', 'ちいかわの、次の予定。', '全国の通販・店舗・イベントを、毎朝8時に確認。'], money: ['MONEY NOTES', 'これからのお金を、見渡す。', '記録した金額と、先の見通しを確認。'], history: ['ARCHIVE', 'これまでの手帖。', '読み返したい日の情報を、ここから。'] };
  const [label, title, subtitle] = titles[state.tab];
  return el('section', { className: 'page-intro' },
    el('div', {}, el('p', { className: 'eyebrow' }, label), el('h1', { id: 'page-title', tabindex: '-1' }, title), el('p', { className: 'subtitle' }, subtitle)),
    el('div', { className: 'edition' }, el('span', {}, state.tab === 'chiikawa' ? '最終確認' : state.tab === 'news' ? '収集日' : '最新の収集'), el('strong', {}, dateLabel(state.tab === 'chiikawa' ? (state.data.chiikawa?.as_of.slice(0, 10) || currentNews().date) : currentNews().date)), el('small', {}, currentNews().date.slice(0, 4))));
}

function jstDay(now = new Date()) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
function watchTime(phase, side) {
  const at = phase[side + '_at'];
  return at ? `${at.slice(0, 10)} ${at.slice(11, 16)}（日本時間）` : phase[side + '_date'] ? `${phase[side + '_date']}（時刻未発表）` : '未発表';
}
function watchStatus(phase, now = new Date()) {
  if (phase.availability !== '未確認') return phase.availability;
  const today = jstDay(now);
  if ((phase.end_at && new Date(phase.end_at) <= now) || (phase.end_date && phase.end_date < today)) return '期間終了';
  if ((phase.start_at && new Date(phase.start_at) > now) || (phase.start_date && phase.start_date > today)) return '開始前';
  if (phase.end_date === today) return '締切日・時刻未発表';
  if (phase.start_at || phase.start_date || phase.end_at || phase.end_date) return '期間内・残枠等未確認';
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

export function watchCalendar(item, phase, now = new Date()) {
  const escape = (s) => String(s).replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll(';', '\\;').replaceAll(',', '\\,');
  const utc = (s) => new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Personal Journal//Chiikawa Watch//JA', 'CALSCALE:GREGORIAN'];
  for (const point of watchPoints({ ...item, phases: [phase] }, now)) {
    lines.push('BEGIN:VEVENT', `UID:${item.id}-${phase.id}-${point.side}@personal-ledger.local`, `DTSTAMP:${utc(now)}`, `SUMMARY:${escape(item.title + '｜' + phase.label + ' ' + point.label)}`);
    if (point.value.includes('T')) {
      lines.push(`DTSTART:${utc(point.value)}`, `DTEND:${utc(new Date(new Date(point.value).getTime() + 60000))}`, 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${escape(phase.label + ' ' + point.label)}`, 'END:VALARM');
    } else {
      const next = new Date(point.value + 'T00:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${point.value.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replaceAll('-', '')}`);
    }
    lines.push(`DESCRIPTION:${escape([phase.kind + '・' + phase.purpose, phase.note, '時刻未発表の日付は終日の予定です。最新条件は公式で再確認してください。', ...item.requirements].join('\n'))}`, `URL:${phase.url || item.url}`, 'END:VEVENT');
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

function watchCard(item) {
  const phases = state.watchKind === 'すべて' ? item.phases : item.phases.filter((p) => p.kind === state.watchKind);
  return el('article', { className: 'watch-card panel' },
    el('div', { className: 'article-meta' }, pill(item.seller), el('span', {}, item.venue)),
    el('h2', {}, link(item.url, item.title)), el('p', { className: 'article-summary' }, item.summary),
    el('div', { className: 'watch-phases' }, ...phases.map((p) => el('section', { className: `watch-phase ${watchEnded(p) ? 'ended-phase' : ''}` },
      el('div', { className: 'watch-phase-heading' }, el('h3', {}, p.label), pill(watchStatus(p), watchEnded(p) ? 'unavailable' : p.kind === '抽選' ? 'partial' : 'checked')),
      el('p', { className: 'watch-kind' }, `${p.kind} ／ ${p.purpose}`),
      el('dl', { className: 'watch-dates' }, el('dt', {}, p.kind === '当落発表' ? '発表' : '開始'), el('dd', {}, watchTime(p, 'start')), el('dt', {}, p.kind === '開催' ? '終了' : '締切'), el('dd', {}, watchTime(p, 'end'))),
      p.note && el('p', { className: 'fine-print' }, p.note),
      el('div', { className: 'watch-phase-actions' }, link(p.url || item.url, '公式の受付案内 ↗', 'source-link'), watchPoints({ ...item, phases: [p] }).length > 0 && el('button', { className: 'text-button', type: 'button', onclick: () => downloadCalendar(item, p) }, '予定を保存 .ics'))))),
    item.requirements.length > 0 && el('details', { className: 'watch-requirements' }, el('summary', {}, '申込前に確認する条件'), el('ul', {}, ...item.requirements.map((s) => el('li', {}, s)))),
    item.notes.length > 0 && el('p', { className: 'fine-print watch-notes' }, item.notes.join(' ')),
    el('div', { className: 'article-bottom' }, el('span', {}, `確認 ${item.checked_at.slice(0, 16).replace('T', ' ')}`), ...item.sources.map((s) => link(s.url, s.label + ' ↗'))));
}

function renderWatchItems() {
  const items = state.data.chiikawa.items.filter((item) => item.phases.some((p) => (state.watchKind === 'すべて' || p.kind === state.watchKind) && (state.watchFinished || !watchEnded(p))));
  const future = (item) => Math.min(Infinity, ...watchPoints(item).map((p) => p.when));
  items.sort((a, b) => future(a) - future(b) || a.title.localeCompare(b.title, 'ja'));
  $('#watch-list').replaceChildren(...(items.length ? items.map(watchCard) : [el('p', { className: 'empty-state' }, 'この条件に合う案件はありません。確認待ちの情報は下に表示しています。')]));
  $('#watch-count').textContent = `${items.length}件`;
  for (const button of document.querySelectorAll('.watch-filter')) {
    const active = button.dataset.kind === state.watchKind; button.classList.toggle('selected', active); button.setAttribute('aria-pressed', String(active));
  }
}

function chiikawaView() {
  const data = state.data.chiikawa;
  if (!data) return el('p', { className: 'empty-state' }, 'ちいかわの情報は、次の収集後に表示します。');
  const now = new Date(), tomorrow = jstDay(new Date(now.getTime() + 86400000));
  const soon = data.items.flatMap((item) => watchPoints(item, now)).filter((p) => p.value.includes('T') ? p.when - now.getTime() <= 86400000 : p.value <= tomorrow).sort((a, b) => a.when - b.when);
  return el('div', { className: 'watch-content' },
    el('p', { className: 'snapshot-note' }, `最終確認 ${data.as_of.slice(0, 16).replace('T', ' ')}（日本時間） · 全国対象 · 毎朝8時に収集`),
    (now.getTime() - new Date(data.as_of).getTime() > 30 * 3600000) && el('p', { className: 'watch-stale' }, '前回確認から時間が経っています。開始時刻・受付状況は公式ページで再確認してください。'),
    el('section', { className: 'watch-upcoming panel' }, sectionTitle('DON’T MISS', 'まもなくの開始・締切', pill('24時間以内・明日まで')),
      soon.length ? soon.map((p) => el('div', { className: 'watch-deadline' }, el('div', {}, el('strong', {}, `${p.label} ${watchTime(p.phase, p.side)}`), el('p', {}, `${p.item.title}｜${p.phase.label}`)), link(p.phase.url || p.item.url, '公式へ ↗'))) : el('p', { className: 'fine-print' }, '確認済みの情報には、直近の開始・締切はありません。未確認候補もご確認ください。')),
    el('p', { className: 'fine-print watch-explanation' }, '入店券と商品購入、抽選と先着、通常販売と受注を分けて表示します。期間内でも在庫や空き枠があるとは限りません。予定の保存は任意です。'),
    el('div', { className: 'news-toolbar' }, el('div', {}, el('span', { className: 'small-heading' }, '販売・イベント一覧'), el('span', { className: 'count', id: 'watch-count', role: 'status' })),
      el('label', { className: 'watch-finished' }, el('input', { type: 'checkbox', checked: state.watchFinished, onchange: (e) => { state.watchFinished = e.target.checked; renderWatchItems(); } }), '終了分も表示')),
    el('div', { className: 'filters' }, ...['すべて', ...new Set(data.items.flatMap((i) => i.phases.map((p) => p.kind)))].map((kind) => el('button', { type: 'button', className: 'filter watch-filter', 'data-kind': kind, onclick: () => { state.watchKind = kind; renderWatchItems(); } }, kind))),
    el('div', { id: 'watch-list', className: 'watch-grid' }),
    data.candidates.length > 0 && el('section', { className: 'panel watch-candidates' }, sectionTitle('NEEDS CONFIRMATION', '公式詳細の確認待ち'), ...data.candidates.map((c) => el('div', { className: 'watch-candidate' }, el('h3', {}, link(c.url, c.title)), el('p', { className: 'fine-print' }, c.reason)))),
    el('section', { className: 'panel watch-sources' }, sectionTitle('SOURCE NOTES', '今回の確認範囲'), ...data.source_checks.map((s) => el('details', { className: 'source-detail' }, el('summary', {}, link(s.url, s.name), pill(sourceLabels[s.status], s.status)), el('p', { className: 'fine-print' }, s.note)))));
}

function articleCard(item, index) {
  const meta = el('div', { className: 'article-meta' }, pill(item.category), el('span', {}, `${item.date_label || '発表'} ${item.published}`));
  const card = el('article', { className: `news-card ${index === 0 && !state.search && state.category === 'すべて' ? 'featured' : ''}` },
    el('div', { className: 'article-number', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
    el('div', { className: 'article-body' }, meta, el('h3', {}, link(item.url, item.title)), el('p', { className: 'article-summary' }, item.summary)));
  const body = card.lastElementChild;
  if (item.relevance || item.action || item.older_reason) body.append(el('details', { className: 'article-details' },
    el('summary', {}, '補足を読む'),
    item.relevance && el('p', {}, item.relevance), item.action && el('p', {}, `確認すること：${item.action}`), item.older_reason && el('p', {}, `今回扱う理由：${item.older_reason}`)));
  body.append(el('div', { className: 'article-bottom' }, el('span', {}, item.publisher), link(item.url, '原文を読む ↗', 'source-link')));
  if (item.discoveries?.length) body.append(el('div', { className: 'discovery-links' }, el('span', {}, '話題の入口'), ...item.discoveries.map((d) => link(d.url, `${d.source}${d.access === 'search_only' ? '（検索結果）' : ''} ↗`))));
  return card;
}

function renderArticles() {
  const news = currentNews();
  const query = state.search.toLocaleLowerCase('ja');
  const items = news.items.filter((item) => (state.category === 'すべて' || item.category === state.category) && `${item.title} ${item.summary} ${item.publisher}`.toLocaleLowerCase('ja').includes(query));
  $('#result-count').textContent = `${items.length}件`;
  $('#news-list').replaceChildren(...(items.length ? items.map(articleCard) : [el('p', { className: 'empty-state' }, '該当する記事はありません。条件を変えてみてください。')]));
  for (const button of document.querySelectorAll('.filter')) {
    const active = button.dataset.category === state.category;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function financeAside() {
  const finance = state.data.finance;
  const balance = finance?.balances?.[0];
  return el('section', { className: 'aside-card money-aside' },
    el('p', { className: 'eyebrow' }, 'MONEY AT A GLANCE'), el('h2', {}, 'お金のメモ'),
    balance ? [el('p', { className: 'balance-label' }, `${balance.name}の記録残高`), el('p', { className: 'aside-amount' }, yen(balance.amount)), el('p', { className: 'fine-print' }, `${balance.as_of} 時点`)] : el('p', { className: 'fine-print' }, '共有用の残高はまだありません。'),
    el('hr'), el('h3', { className: 'small-heading' }, '登録されている支払予定'),
    ...(finance?.payments?.slice(0, 2) || []).map((p) => el('div', { className: 'mini-payment' }, el('div', {}, el('small', {}, p.day), el('span', {}, p.name)), el('strong', {}, yen(p.amount)))),
    el('p', { className: 'fine-print' }, '最新の共有用集計です。記録後の入出金や未取得の明細は含みません。'),
    el('button', { className: 'secondary-button', type: 'button', onclick: () => changeTab('money') }, 'お金の見通しを確認 →'));
}

function coverageCard(news) {
  return el('section', { className: 'aside-card coverage-card' }, el('p', { className: 'eyebrow' }, 'SOURCE NOTES'), el('h2', {}, '今回の収集範囲'),
    el('p', { className: 'fine-print' }, '読めた公開情報の範囲です。各サービスの全投稿を網羅しているわけではありません。'),
    ...news.source_checks.map((s) => el('details', { className: 'source-detail' },
      el('summary', {}, el('span', {}, s.source), pill(sourceLabels[s.status], s.status)),
      el('p', { className: 'fine-print' }, s.note), el('div', { className: 'source-urls' }, ...s.urls.map((url, i) => link(url, `確認先 ${i + 1} ↗`))))));
}

function newsView() {
  const news = currentNews();
  const categories = ['すべて', ...new Set(news.items.map((i) => i.category))];
  const search = el('input', { id: 'news-search', type: 'search', placeholder: '気になるキーワードを探す', 'aria-label': '記事を検索', autocomplete: 'off', oninput: (e) => { state.search = e.target.value; renderArticles(); } });
  search.value = state.search;
  return el('div', { className: 'content-grid' },
    el('section', { className: 'news-column', 'aria-label': '収集した記事' },
      el('div', { className: 'news-toolbar' }, el('div', {}, el('span', { className: 'small-heading' }, '今日のピックアップ'), el('span', { id: 'result-count', className: 'count', role: 'status' })), search),
      el('div', { className: 'filters', 'aria-label': '記事の分類' }, ...categories.map((name) => el('button', { type: 'button', className: 'filter', 'data-category': name, onclick: () => { state.category = name; renderArticles(); } }, name))),
      news.research_note && el('details', { className: 'research-note' }, el('summary', {}, '今回の更新メモ'), el('p', {}, news.research_note)),
      el('div', { id: 'news-list', className: 'news-list' })),
    el('aside', { className: 'sidebar' }, financeAside(), coverageCard(news)));
}

function moneyView() {
  const f = state.data.finance;
  if (!f) return el('p', { className: 'empty-state' }, '家計の共有用集計はまだありません。');
  const amount = (value) => el('strong', { className: `money-value ${value < 0 ? 'negative' : ''}` }, yen(value));
  const cards = el('div', { className: 'money-metrics' },
    ...f.balances.map((b) => el('section', { className: 'metric balance-metric' }, el('p', {}, `${b.name}の記録残高`), amount(b.amount), el('small', {}, `${b.as_of} 時点`))),
    ...[['記録分の入金', f.summary.income], ['記録分の出金', -f.summary.expense]].map(([label, value]) => el('section', { className: 'metric' }, el('p', {}, label), f.actual_count ? amount(value) : el('strong', {}, '未集計'), el('small', {}, `${f.month}・支払日基準`))));
  const schedule = el('section', { className: 'panel' }, sectionTitle('PAYMENT SCHEDULE', 'これからの支払予定', pill(`${f.payments.length}件`)),
    el('div', { className: 'payments' }, ...f.payments.map((p) => el('div', { className: 'payment-row' },
      el('div', { className: 'payment-date' }, el('strong', {}, p.day.slice(8)), el('small', {}, `${p.day.slice(0, 4)}.${p.day.slice(5, 7)}`)),
      el('div', { className: 'payment-name' }, el('h3', {}, p.name), el('span', {}, p.kind), p.provisional && pill('請求未確定', 'partial')),
      el('strong', { className: 'payment-amount' }, yen(p.amount))))));
  const forecast = f.cashflow && el('section', { className: 'panel' }, sectionTitle('CASHFLOW OUTLOOK', '条件付きの資金繰り'),
    el('p', { className: 'fine-print' }, `試算の基準日 ${f.cashflow.as_of}。${f.cashflow.note}`),
    el('div', { className: 'table-wrap' }, el('table', { className: 'forecast-table' },
      el('thead', {}, el('tr', {}, ...['対象月', '条件付き月末残高', '支出が増えた場合'].map((s) => el('th', { scope: 'col' }, s)))),
      el('tbody', {}, ...f.cashflow.rows.map((r) => el('tr', {}, el('th', { scope: 'row' }, r.month), el('td', {}, amount(r.planned_end)), el('td', {}, amount(r.higher_spending_end))))))),
    el('div', { className: 'conditions' }, el('h3', { className: 'small-heading' }, 'この試算が前提にしていること'), el('ul', {}, ...f.cashflow.conditions.map((s) => el('li', {}, s)))),
    f.cashflow.reported_payments?.length > 0 && el('details', { className: 'article-details' }, el('summary', {}, '本人申告・原本未取得の支払額'), ...f.cashflow.reported_payments.map((p) => el('p', {}, `${p.month} ${p.name} ${yen(p.amount)} — ${p.status}`))));
  const maximum = Math.max(1, ...f.spending_by_category.map((c) => Math.abs(c.amount)));
  const categories = el('section', { className: 'panel' }, sectionTitle('SPENDING NOTES', '記録分の支出内訳'),
    el('p', { className: 'fine-print' }, `${f.month}・取得済みの明細 ${f.actual_count}件。未取得の明細は含みません。`),
    ...f.spending_by_category.map((c) => el('div', { className: 'category-row' }, el('span', {}, c.category), el('strong', {}, yen(Math.abs(c.amount))), el('progress', { value: Math.abs(c.amount), max: maximum, 'aria-label': `${c.category} ${yen(Math.abs(c.amount))}` }))));
  const coverage = el('section', { className: 'panel' }, sectionTitle('DATA COVERAGE', '明細の取得状況'),
    el('p', { className: 'fine-print' }, '最新日まで全件取得できているという意味ではありません。明細がない月の支出は未集計です。'),
    ...f.coverage.map((c) => el('div', { className: 'coverage-row' }, el('strong', {}, c.name), el('span', {}, `利用日 ${c.last_usage || '未取得'}`), el('span', {}, `支払日 ${c.last_payment || '未取得'}`), pill(c.month_count ? `対象月 ${c.month_count}件` : '対象月は未集計', c.month_count ? 'checked' : 'partial'))));
  return el('div', { className: 'money-content' }, el('p', { className: 'snapshot-note' }, `家計集計の作成：${f.generated_at}　／　対象月：${f.month}`), cards,
    el('p', { className: 'fine-print' }, '残高は記録時点の金額です。現在使える金額や日々の支払可能性を示すものではありません。'),
    el('div', { className: 'money-grid' }, el('div', { className: 'panel-stack' }, schedule, forecast), el('div', { className: 'panel-stack' }, categories, coverage)));
}

function historyView() {
  return el('section', { className: 'archive-grid', 'aria-label': '収集日の一覧' }, ...state.data.briefings.map((news) =>
    el('article', { className: 'archive-card' }, el('p', { className: 'eyebrow' }, news.date === state.data.briefings[0].date ? 'LATEST EDITION' : 'PAST EDITION'),
      el('h2', {}, dateLabel(news.date, true)), el('p', { className: 'subtitle' }, `${news.items.length}件の情報`),
      el('p', { className: 'archive-preview' }, news.items.slice(0, 3).map((i) => i.title).join(' / ')),
      el('button', { type: 'button', className: 'secondary-button', onclick: () => { state.day = news.date; state.category = 'すべて'; state.search = ''; changeTab('news'); } }, 'この日の手帖をひらく →'))));
}

function render() {
  $('#app').replaceChildren(navigation(), headline(), state.tab === 'news' ? newsView() : state.tab === 'chiikawa' ? chiikawaView() : state.tab === 'money' ? moneyView() : historyView(),
    el('div', { className: 'app-end' }, el('span', {}, '手元の記録を、ひとつずつ。'), link('https://github.com/k0825/personal-ledger/blob/main/life/today.md', 'GitHubで確認 ↗')));
  if (state.tab === 'news') renderArticles();
  if (state.tab === 'chiikawa' && state.data.chiikawa) renderWatchItems();
}

const fromBase64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

export async function decryptEnvelope(envelope, passphrase) {
  if (envelope.schema !== 1 || envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== 600000) throw new Error('invalid envelope');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.trim()), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(envelope.salt), iterations: envelope.iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv), additionalData: new TextEncoder().encode('personal-ledger:site:v1'), tagLength: 128 }, key, fromBase64(envelope.data));
  const data = JSON.parse(new TextDecoder().decode(plain));
  if (data.schema !== 1 || !Array.isArray(data.briefings) || !data.briefings.length) throw new Error('invalid data');
  return data;
}

$('#unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  if (!globalThis.crypto?.subtle) { $('#gate-status').textContent = 'HTTPSのURLで開いてください。このブラウザでは手帖を開けません。'; return; }
  busy = true;
  $('#unlock').disabled = true;
  $('#gate-status').textContent = '手帖をひらいています…';
  try {
    const response = await fetch('./data.enc.json', { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error('network');
    state.data = await decryptEnvelope(await response.json(), $('#passphrase').value);
    state.day = state.data.briefings[0].date;
    state.tab = location.hash === '#chiikawa' ? 'chiikawa' : 'news'; state.search = ''; state.category = 'すべて';
    $('#passphrase').value = '';
    render();
    $('#gate').hidden = true; $('#app').hidden = false; $('#lock').hidden = false;
    $('#page-title').focus({ preventScroll: true });
  } catch {
    state.data = null;
    $('#gate-status').textContent = '開けませんでした。閲覧キーと通信状態を確認して、もう一度お試しください。';
  } finally {
    busy = false; $('#unlock').disabled = false;
  }
});

$('#lock').addEventListener('click', () => {
  state.data = null; state.day = null; state.search = ''; state.category = 'すべて';
  $('#app').replaceChildren(); $('#app').hidden = true; $('#lock').hidden = true; $('#gate').hidden = false;
  $('#gate-status').textContent = '手帖を閉じました。もう一度開くには閲覧キーを入力してください。';
  $('#passphrase').value = ''; $('#passphrase').focus();
  window.scrollTo({ top: 0, behavior: 'instant' });
});
