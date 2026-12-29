// 이벤트. 스크립트가 마지막에 만든 값(auto)을 tools/data-state.json에 남긴다.
// 앱의 값이 auto와 같으면 새 원본을 따라가고, 다르면 사람이 고친 것으로 보고 지킨다.
// 이름·종류·요약(한글과 영어)은 한 묶음이다. 하나라도 사람이 고쳤는데 원본의 내용이 바뀌면 그 행사를 통째로 보류한다.
import crypto from 'node:crypto';
import { Stop } from './sources.mjs';
import { eventName, eventNotes, eventType, knownType } from './names.mjs';

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z?)$/;
const HOUR = 3600000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const hash = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
export const codeOf = (...v) => hash(v).slice(0, 8); // 확인번호. 내용이 같으면 다음 실행에서도 같다

export const kstNow = now => new Date(now + 9 * HOUR).toISOString().slice(0, 16).replace('T', ' ');
// Z가 붙은 시각만 KST로 바꾸고, 나머지는 현지 시각 그대로 둔다
export function appTime(t) {
  const iso = t.endsWith('Z') ? new Date(Date.parse(t) + 9 * HOUR).toISOString() : t;
  return iso.slice(0, 16).replace('T', ' ');
}
// 2월 29일이 없는 해처럼 달력에 없는 날짜도 거른다 (Date는 3월 1일로 넘겨 버린다)
export function realTime(t) {
  if (typeof t !== 'string' || !TIME.test(t)) return false;
  const utc = Date.parse(t.slice(0, 19) + 'Z');
  return !isNaN(utc) && new Date(utc).toISOString().slice(0, 19) === t.slice(0, 19);
}
export function linkKey(link) { // 주소 끝의 /, 물음표 뒤, 대소문자 차이를 없앤다
  try {
    const u = new URL(link);
    return u.protocol === 'https:' ? `https://${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}` : null;
  } catch { return null; }
}
const noImages = v => Array.isArray(v) ? v.map(noImages) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'image').map(([k, x]) => [k, noImages(x)])) : v;

// 원본에서 쓰는 것만 추린다. 혜택은 그 이벤트 자신의 extraData에서, 행사 종류에 맞는 칸만 읽는다
export function readSource(raw) {
  if (!Array.isArray(raw)) throw new Stop('이벤트 원본의 형식이 바뀌었습니다 (목록이 아님).');
  if (!raw.length) throw new Stop('이벤트 원본이 비었습니다.');
  const bad = [], rows = [];
  let undated = 0;
  for (const e of raw) {
    const miss = ['eventID', 'name', 'eventType', 'heading', 'link'].filter(k => typeof e?.[k] !== 'string' || !e[k].trim());
    if (miss.length) { bad.push(`이벤트 ${e?.name || e?.eventID || '?'}: ${miss.join(', ')} 없음`); continue; }
    const key = linkKey(e.link);
    if (!key) bad.push(`이벤트 ${e.name}: 원문 주소가 틀립니다 (${e.link})`);
    for (const k of ['start', 'end']) if (e[k] != null && !realTime(e[k])) bad.push(`이벤트 ${e.name}: 시각 형식이 바뀌었거나 없는 날짜입니다 (${k}: ${e[k]})`);
    if (!e.start || !e.end) undated++;
    const x = e.extraData || {}, texts = e.eventType === 'pokemon-spotlight-hour' ? [x.spotlight?.bonus]
      : e.eventType === 'community-day' ? (x.communityday?.bonuses || []).map(b => b?.text) : [];
    const found = texts.filter(b => b != null);
    if (found.some(b => typeof b !== 'string')) { bad.push(`이벤트 ${e.name}: 혜택 형식이 바뀌었습니다.`); continue; }
    rows.push({ key, link: e.link, s: { id: e.eventID, name: e.name.trim(), type: e.eventType, heading: e.heading, start: e.start || null, end: e.end || null,
      bonus: found.map(b => b.replace(/\*+$/, '').trim()).filter(Boolean), detail: hash(noImages(x)) } });
  }
  if (undated > Math.max(3, raw.length * 0.3)) bad.push(`이벤트 ${raw.length}건 중 ${undated}건에 날짜가 없습니다.`);
  if (bad.length) throw new Stop(...bad);
  // 같은 id나 같은 주소가 서로 다른 내용으로 두 번 나오면 어느 쪽이 맞는지 알 수 없다
  const events = new Map(), clash = new Map();
  for (const r of rows) for (const o of rows) if (r !== o && (r.key === o.key || r.s.id === o.s.id) && !(r.key === o.key && same(r.s, o.s))) clash.set(r.key, r);
  for (const r of rows) if (!clash.has(r.key)) events.set(r.key, r);
  return { events, clash };
}

// 원본에서 만든 앱의 값
export function generate(s, names) {
  const start = appTime(s.start), end = appTime(s.end), { notes, notesEn } = eventNotes(s);
  return { ...eventName(s, names), ...eventType(s), start, end, notes: { notes, notesEn } };
}
const TIMES = { start: '시작 시각', end: '종료 시각' };
const LABELS = { name: '한글 이름', nameEn: '영문 이름', type: '종류', typeKo: '한글 종류', typeEn: '영문 종류', notes: '한글 요약', notesEn: '영문 요약', ...TIMES };
const textOf = e => Object.fromEntries(['name', 'nameEn', 'type', 'typeKo', 'typeEn', 'notes', 'notesEn'].map(k => [k, e[k]]));
const autoText = g => textOf({ ...g, ...g.notes });
const getField = (e, f) => f === 'notes' ? { notes: e.notes, notesEn: e.notesEn } : e[f];
const show = v => (Array.isArray(v) ? v.join(', ') : v) || '없음';
const brief = s => `${s.name}${s.bonus.length ? ` [${s.bonus.join(', ')}]` : ''}`;

// 마지막으로 확인된 이벤트 목록과 지금 파일의 차이. 하나마다 확인번호를 붙인다
export function eventEdits(before, after) {
  const map = l => new Map(l.map(e => [linkKey(e.link) || e.link, e])), a = map(before), b = map(after), out = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k);
    if (same(x, y)) continue;
    const what = !x ? `추가됨 (${y.start} ~ ${y.end}, ${show(y.notes)})` : !y ? '지워짐'
      : [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(f => !same(x[f], y[f])).map(f => `${LABELS[f] || f} ${show(x[f])} → ${show(y[f])}`).join(', ');
    out.push({ code: codeOf('edit', k, x || null, y || null), text: `events.js의 ${(x || y).name}: ${what}. ${k}` });
  }
  return out;
}

/* 결과: events, state(이벤트 기록), review(알림), ask(확인 전에는 올리지 않는 것), summary, used(쓰인 확인번호) */
export function buildEvents(app, state, src, names, now, accept = new Set()) {
  const today = kstNow(now), first = new Date(now + 9 * HOUR);
  const cutoff = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); // 지난달 1일. 지난달 달력까지는 온전히 남긴다
  const review = [], ask = [], added = [], changed = [], removed = [], used = new Set(), st = {};
  const ok = code => { if (!accept.has(code)) return false; used.add(code); return true; };
  const list = app.POGO_EVENTS.map(e => ({ ...e })), byKey = new Map(list.map(e => [linkKey(e.link), e]));
  const old = { ...state.events }, keyOfId = new Map(Object.entries(old).map(([k, b]) => [b.id, k]));

  const add = (key, link, s) => {
    if (!s.start || !s.end || appTime(s.start) >= appTime(s.end)) { review.push(`${s.name}: ${s.start && s.end ? '종료가 시작보다 빨라' : '날짜가 아직 없어'} 넣지 않았습니다. ${link}`); return; }
    const g = generate(s, names);
    if (g.end.slice(0, 10) < cutoff) return;
    const row = { name: g.name, type: g.type, typeKo: g.typeKo, start: g.start, end: g.end, startDate: g.start.slice(0, 10), endDate: g.end.slice(0, 10),
      notes: g.notes.notes, link, typeEn: g.typeEn, nameEn: g.nameEn, notesEn: g.notes.notesEn };
    const at = list.findIndex(x => x.start > row.start);
    list.splice(at < 0 ? list.length : at, 0, row);
    byKey.set(key, row);
    added.push(`${row.name} (${row.start} ~ ${row.end})`);
    if (!knownType(s.type)) review.push(`${row.name}: 처음 보는 이벤트 종류(${s.type})라 종류 이름을 영어로 두었습니다. ${link}`);
    if (row.type === 'pokemon-go-tour' && row.startDate !== row.endDate && row.start.slice(11) >= row.end.slice(11)) review.push(`${row.name}: 회차가 자정을 넘어 매일 시간이 아니라 전체 기간으로 표시됩니다. ${link}`);
    st[key] = { ...s, auto: g };
  };
  const hold = (key, before, s, link, why) => {
    const code = codeOf('conflict', key, before, s, byKey.get(key) || null);
    if (ok(code)) return false;
    review.push(`${s.name}: ${why} 기존 이벤트를 그대로 두고 보류했습니다. 새 내용이 맞으면 확인번호 ${code}. ${link}`);
    return true;
  };

  const lost = Object.keys(old).filter(k => byKey.has(k) && byKey.get(k).end > today && !old[k].gone && !src.events.has(k) && !src.clash.has(k));
  const live = Object.keys(old).filter(k => byKey.has(k) && byKey.get(k).end > today);
  if (lost.length > Math.max(3, live.length * 0.3)) {
    const code = codeOf('lost', lost.map(k => [k, old[k].id, old[k].name, old[k].start, old[k].end]));
    if (!ok(code)) ask.push({ code, text: `아직 끝나지 않은 이벤트 ${live.length}건 중 ${lost.length}건이 원본에서 한꺼번에 사라졌습니다 (${lost.map(k => byKey.get(k).name).join(', ')}).` });
  }

  for (const [key, r] of src.clash) {
    review.push(`${r.s.name}: 원본에 같은 번호나 주소가 서로 다른 내용으로 두 번 있어 보류했습니다. ${r.link}`);
    if (old[key]) st[key] = old[key];
  }
  for (const [key, { s, link }] of src.events) {
    // 번호가 같은데 주소만 바뀐 경우: 이름까지 같으면 같은 행사다
    const from = keyOfId.get(s.id);
    if (from !== undefined && from !== key) {
      if (!old[key] && old[from].name === s.name && !src.events.has(from) && !byKey.has(key)) {
        old[key] = old[from]; delete old[from];
        const e = byKey.get(from);
        if (e) { e.link = link; byKey.delete(from); byKey.set(key, e); changed.push(`${e.name}: 원문 주소 변경`); }
      } else if (hold(key, old[from], s, link, '번호가 다른 행사와 겹쳐')) { if (old[key]) st[key] = old[key]; continue; }
    }
    let base = old[key], e = byKey.get(key);
    if (base && base.id !== s.id) {
      if (hold(key, base, s, link, `같은 주소의 행사가 다른 행사로 바뀌어(${base.name} → ${s.name})`)) { st[key] = base; continue; }
      if (e) { list.splice(list.indexOf(e), 1); byKey.delete(key); removed.push(`교체: ${e.name}`); }
      base = e = undefined;
    }
    if (!e) {
      if (base) st[key] = base; // 앱에서 사람이 지운 이벤트는 다시 넣지 않는다
      else add(key, link, s);
      continue;
    }
    // 원본의 날짜가 비었거나 거꾸로면 시간은 지난 값을 쓴다
    const next = { ...s }, dated = s.start && s.end && appTime(s.start) < appTime(s.end);
    if (!dated) {
      if (!base) { review.push(`${e.name}: 원본의 날짜가 비었거나 거꾸로입니다. ${link}`); continue; }
      next.start = base.start; next.end = base.end;
      if (!same([s.start, s.end], [base.start, base.end])) review.push(`${e.name}: 원본의 날짜가 비었거나 거꾸로라 기존 시간을 유지합니다. ${link}`);
    }
    // 이름의 재료가 그대로면 다시 만들지 않는다. 영어로 남아 있던 이름은 사전에 생겼는지 다시 본다
    const sameName = base && base.name === next.name && base.type === next.type && base.heading === next.heading;
    const g = sameName && /[가-힣]/.test(base.auto.name) ? { ...generate(next, NO_NAMES), ...pickName(base.auto) } : generate(next, names);
    const auto = base?.auto || g, open = {}, want = autoText(g), hand = !same(textOf(e), autoText(auto));
    if (!same(want, autoText(auto)) && !same(textOf(e), want)) {
      const use = () => { changed.push(`${e.name}: ${Object.keys(want).filter(f => !same(e[f], want[f])).map(f => `${LABELS[f]} ${show(e[f])} → ${show(want[f])}`).join(', ')}`); Object.assign(e, want); };
      if (!hand) use();
      else if (!sameName || !same(base.bonus, next.bonus)) { // 사람이 고친 문구가 있는데 원본의 내용이 바뀌었다
        const [keepCode, useCode] = ['keep', 'use'].map(x => codeOf(x, key, base, next, e));
        if (ok(useCode)) use();
        else if (!ok(keepCode)) {
          review.push(`${e.name}: 사람이 고친 문구가 있는데 원본의 내용이 바뀌어 이 행사를 그대로 두고 보류했습니다 (${brief(base)}, ${base.start} ~ ${base.end} → ${brief(next)}, ${next.start} ~ ${next.end}). 앱의 문구가 그대로 맞으면 확인번호 ${keepCode}, 새 원본대로 "${want.name}" [${show(want.notes)}]로 바꾸려면 확인번호 ${useCode}. ${link}`);
          st[key] = base;
          continue;
        }
      }
    }
    if (dated && base) for (const k of ['start', 'end']) {
      // 시간대 표기(Z)가 붙거나 빠지고, 또는 정확히 9시간 움직이면 원본의 실수일 수 있다
      const shift = (Date.parse(appTime(s[k]).replace(' ', 'T') + 'Z') - Date.parse(appTime(base[k]).replace(' ', 'T') + 'Z')) / HOUR;
      const zone = s[k].endsWith('Z') !== base[k].endsWith('Z');
      if (!zone && Math.abs(shift) !== 9) continue;
      const code = codeOf('zone', key, s.id, s.name, k, base[k], s[k], e[k]);
      if (!ok(code)) ask.push({ code, text: `${e.name}: 원본의 ${TIMES[k]}이 ${zone ? '시간대 표기가 달라졌습니다' : '정확히 9시간 움직였습니다'} (${base[k]} → ${s[k]}, 앱 표시 ${appTime(base[k])} → ${appTime(s[k])}). ${link}` });
    }
    for (const [f, o] of Object.entries(base?.open || {})) // 그 필드를 사람이 고쳤거나 확인번호를 받았으면 끝난 것이다
      if (f !== 'gone' && hash(getField(e, f)) === o.app && !ok(o.code)) open[f] = o;
    const flag = (f, why) => { const code = codeOf('open', key, f, base, next, getField(e, f)); if (!ok(code)) open[f] = { why, code, app: hash(getField(e, f)) }; };
    let moved = false;
    for (const [f, label] of Object.entries(TIMES)) {
      if (g[f] === auto[f] || e[f] === g[f]) continue;
      if (e[f] === auto[f]) {
        changed.push(`${e.name}: ${label} ${e[f]} → ${g[f]}`);
        e[f] = g[f]; e[f + 'Date'] = g[f].slice(0, 10);
        moved = true;
      } else flag(f, `원본의 ${label} 바뀜 (${auto[f]} → ${g[f]}), 앱의 값 유지`);
    }
    const handNotes = e.notes.length && !same(getField(e, 'notes'), g.notes);
    if (handNotes && !open.notes && base && (moved || base.detail !== s.detail)) flag('notes', `${moved ? '시간' : '원문 세부 내용'}이 바뀜 (${moved ? `${e.start} ~ ${e.end}` : s.detail}), 직접 쓴 요약 확인`);
    st[key] = { ...next, auto: g, ...Object.keys(open).length ? { open } : {} };
  }
  for (const [key, base] of Object.entries(old)) {
    const e = byKey.get(key);
    if (st[key] || src.events.has(key) || !e) continue;
    const { open, ...rest } = base;
    st[key] = rest;
    if (e.end <= today) continue;
    const o = base.gone ? open?.gone : { why: '끝나기 전에 원본에서 사라짐. 취소됐으면 events.js에서 지우기', code: codeOf('gone', key, base.id, base.name, base.start, base.end, e), app: '' };
    st[key].gone = true;
    if (o && !ok(o.code)) st[key].open = { gone: o };
  }
  for (const [key, s] of Object.entries(st)) for (const o of Object.values(s.open || {})) review.push(`${byKey.get(key)?.name || s.name}: ${o.why}. 그대로 맞으면 확인번호 ${o.code}. ${key}/`);
  for (const e of list) {
    if (!/[가-힣]/.test(e.name)) review.push(`${e.name}: 한글로 옮기지 못해 영어로 표시됩니다. ${e.link}`);
    const left = e.notes.filter(n => !/[가-힣]/.test(n));
    if (left.length) review.push(`${e.name}: 요약 일부가 영어입니다 (${left.join(', ')}). ${e.link}`);
  }
  // 오래된 이벤트 정리만으로는 파일을 바꾸지 않는다
  let out = list;
  if (!same(list, app.POGO_EVENTS)) {
    out = list.filter(e => e.endDate >= cutoff);
    for (const e of list) if (e.endDate < cutoff) { removed.push(`지난달 이전에 끝나 제외: ${e.name}`); if (!src.events.has(linkKey(e.link))) delete st[linkKey(e.link)]; }
  }
  return { events: out, state: st, review, ask, used, summary: [...added.map(x => `추가: ${x}`), ...changed.map(x => `변경: ${x}`), ...removed] };
}
// 이름은 지난 값을 그대로 쓸 것이라 사전이 필요 없다
const NO_NAMES = { species: () => '-' };
const pickName = a => ({ name: a.name, nameEn: a.nameEn });
