// Only public, verified schedules go into the draft. Account data and viewing keys never do.
const kinds = new Set(['抽選', '予約', '先着', '受注', '当落発表', '入金']);
const inactive = new Set(['完売', '受付終了', '中止']);
const clean = text => String(text || '').replace(/[\r\n\t]+/g, ' ').replace(/@/g, '＠').replace(/[#]/g, '＃').replace(/[[\]<>*`~]/g, '').trim();
const short = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const at = (phase, side) => phase[side + '_at'] || phase[side + '_date'] || '';
const result = p => p.kind === '当落発表';
const startName = p => result(p) ? '当落発表' : p.kind === '入金' ? '入金開始' : p.kind + '開始';

function safeLink(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid source');
  return url.href.replaceAll('(', '%28').replaceAll(')', '%29');
}

export function jstDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function eligible(p) {
  return !inactive.has(p.availability) && (kinds.has(p.kind) || (p.kind === 'キャンペーン' && p.purpose === '参加'));
}

export function todoDate(value) {
  if (!value) return '';
  const [year, month, day] = value.slice(0, 10).split('-');
  return year + '年' + Number(month) + '月' + Number(day) + '日' +
    (value.includes('T') ? ' ' + value.slice(11, 16) : ' 時刻未確認');
}

function heading(item, p) {
  const title = clean(item.title);
  const venue = clean(item.venue);
  const label = clean(p.label);
  const extraVenue = venue.replace(/^\S+[都道府県] /, '');
  const extraLabel = result(p) ? (/当落|抽選結果/.test(title) ? '' : '当落確認') :
    ['入店整理券', '当日整理券', '整理券配布'].includes(label) ? '' : label;
  return [title, extraVenue && !title.includes(extraVenue) && extraVenue, extraLabel && !title.includes(extraLabel) && extraLabel].filter(Boolean).join(' ');
}

function byDate(a, b) {
  return a.day.localeCompare(b.day) || Number(a.dateOnly) - Number(b.dateOnly) ||
    a.when.localeCompare(b.when) || Number(b.deadline) - Number(a.deadline) || a.key.localeCompare(b.key);
}

// One decision per phase, with both times retained. A repeated daily entry has its own phase id.
export function agenda(items, now = new Date()) {
  const today = jstDate(now);
  const tomorrow = jstDate(new Date(now.getTime() + 86400000));
  const rows = [];
  for (const item of items) {
    for (const p of item.phases) {
      if (!eligible(p)) continue;
      const start = at(p, 'start'), end = at(p, 'end');
      if (end && (end.includes('T') ? Date.parse(end) <= now.getTime() : end < today)) continue;
      const inside = value => [today, tomorrow].includes(value.slice(0, 10));
      const deadline = inside(end) && (!inside(start) || (start.includes('T') && Date.parse(start) <= now.getTime()));
      const when = deadline ? end : start;
      if (!inside(when)) continue;
      const day = when.slice(0, 10);
      const key = item.id + '/' + p.id;
      const label = deadline ? (p.kind === '入金' ? '入金期限' : p.kind + '締切') : startName(p);
      const dateOnly = !when.includes('T');
      const time = dateOnly ? '時刻未確認' : when.slice(11, 16);
      rows.push({ item, phase: p, key, heading: heading(item, p), day, when, deadline, dateOnly,
        time, label, start, end, source: safeLink(p.url || item.url) });
    }
  }
  return rows.sort(byDate);
}

export function issueLinks(repo, number) {
  if (!/^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(repo) || !Number.isSafeInteger(number) || number <= 0) throw new Error('Invalid issue location');
  const base = 'https://github.com/' + repo + '/issues';
  const filter = state => base + '?q=' + encodeURIComponent('is:issue is:' + state + ' label:"life:action"');
  return { board: base + '/' + number, open: filter('open'), closed: filter('closed'),
    create: base + '/new?template=02-action.yml', newIssue: base + '/new' };
}

function draft(path, title, lines) {
  const url = new URL(path);
  url.searchParams.set('labels', 'life:action');
  url.searchParams.set('title', short(clean(title), 92));
  url.searchParams.set('body', lines.join('\n'));
  return url.href;
}

export function issueForPhase(links, item, p) {
  if (!eligible(p)) return null;
  const start = at(p, 'start'), end = at(p, 'end');
  const lines = [];
  if (start) lines.push(startName(p) + ' ' + todoDate(start));
  if (end) lines.push((p.kind === '入金' ? '入金期限 ' : '締切 ') + todoDate(end));
  if (!start && !end) lines.push('日程は公式案内で確認');
  const checks = [];
  if (result(p)) checks.push('申込済みなら当落を確認する');
  else if (p.kind === '入金') checks.push('当選と支払条件を確認する', '必要な場合は期限までに入金して記録を確認する');
  else {
    checks.push('対象と受付条件を確認する', p.kind === '受注' ? '注文して受付を確認する' :
      p.kind === 'キャンペーン' ? '必要な手続きを確認する' : '申し込んで受付を確認する');
  }
  // Keep later results and payment separate from ordinary follow-up sales.
  if (p.kind === '抽選' || result(p)) {
    const follows = item.phases.filter(q => eligible(q) && (q.kind === '入金' || (p.kind === '抽選' && result(q))));
    for (const q of follows) {
      const value = result(q) ? at(q, 'start') : at(q, 'end');
      if (value && start && value < start.slice(0, 10)) continue;
      checks.push((result(q) ? '当落を確認する' : '当選して入金が必要な場合のみ支払う') + (value ? ' ' + todoDate(value) : ''));
    }
  }
  const todo = checks.map(s => '- [ ] ' + s);
  const ref = '[公式案内](<' + safeLink(p.url || item.url) + '>)';
  const title = heading(item, p);
  const required = [...lines, '', ...todo, '', ref];
  const notes = [p.note, ...item.requirements].filter(Boolean).map(v => short(clean(v), 105));
  let link = draft(links.newIssue, title, required);
  for (let n = 1; n <= notes.length; n++) {
    const next = draft(links.newIssue, title, [...required, '', ...notes.slice(0, n)]);
    if (next.length > 1850) break;
    link = next;
  }
  return link.length <= 1950 ? link : links.create;
}

export function issueForNotice(links, item) {
  if (item.category !== '家計・制度') return null;
  const lines = ['- [ ] 自分が対象か確認する', '- [ ] 期限と必要な書類を確認する', '- [ ] 該当する場合のみ手続きする', '',
    '[公式案内](<' + safeLink(item.url) + '>)'];
  const link = draft(links.newIssue, item.title, lines);
  return link.length <= 1950 ? link : links.create;
}
