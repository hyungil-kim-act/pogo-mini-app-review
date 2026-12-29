// 새로 만든 파일을 앱에 넣기 전에 검사한다.
// bad: 틀린 데이터라 멈춘다. ask: 맞을 수도 있지만 사람이 확인하기 전에는 올리지 않는다.
import crypto from 'node:crypto';
import { LEAGUE_KO } from './sources.mjs';
import { loadApp, DATA_FILES, MON_ID, MOVE_ID } from './app-files.mjs';
import { eventNotes, eventType } from './names.mjs';
import { codeOf, linkKey } from './events.mjs';
import { extraRec } from './pvp.mjs';

const TYPES = new Set('normal fighting flying poison ground rock bug ghost steel fire water grass electric psychic ice dragon dark fairy'.split(' '));
const COUNT_LIMIT = 0.1, LEGACY_LIMIT = 0.1, TOP = 10; // 최근 PvPoke 커밋에서는 종 수 1% 이내, 레거시 변화 0이었다
const SIZE = { 'data.js': [0.7, 1.4], 'leagues.js': [0.7, 1.4], 'moves.js': [0.7, 1.4], 'events.js': [0.3, 3], 'sprite-sheets.js': [0.7, 1.4] };
const SIBLING = { gl: 'mega', mega: 'gl', ml: 'ml_mega', ml_mega: 'ml' }; // 참가 조건이 같은 리그 (메가만 다름)
const BUFF = /^(자신|상대)( (공격|방어) [+-][1-4]){1,2}( · 상대( (공격|방어) [+-][1-4]){1,2})?( \(\d{1,2}%\))?$/;
const CELL = 64;

export const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const leagueOf = d => ({ gl: d.POGO_GL.map(p => [p.id, p.score]), mega: d.POGO_MEGA_RANKS, ...d.POGO_LEAGUE_RANKS });
const kst = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' });
// 만들 때와 다른 방법(표준 시간대 정보)으로 다시 계산해 맞춰 본다
export const kstByZone = t => t.endsWith('Z') ? kst.format(new Date(t)) : t.slice(0, 16).replace('T', ' ');
const some = l => l.slice(0, 20).join(', ') + (l.length > 20 ? ` 외 ${l.length - 20}` : '');
const undated = b => b.toString().replace(/^window\.POGO_(EVENTS_|LEAGUE_)?UPDATED = .*$/gm, ''); // 갱신일만 다르면 같은 내용으로 본다
const sameSet = (a, b) => a.length === new Set(a).size && a.length === new Set(b).size && a.every(x => b.includes(x));

export function webpSize(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP' || b.readUInt32LE(4) + 8 > b.length) return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, (v >>> 14 & 0x3fff) + 1]; }
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  return null;
}

// 상태 파일의 형식
export function checkState(s) {
  const obj = v => v && typeof v === 'object' && !Array.isArray(v), sha = v => /^[0-9a-f]{40}$/.test(v);
  if (!obj(s) || s.version !== 2 || !obj(s.events) || !obj(s.files) || !obj(s.frozen) || !obj(s.sources)) return ['tools/data-state.json의 형식이 틀립니다.'];
  const bad = [];
  if (!Array.isArray(s.approved?.events) || typeof s.approved.updated !== 'string') bad.push('tools/data-state.json에 확인된 이벤트 목록이 없습니다.');
  if (!sha(s.sources.pvpoke) || !sha(s.sources.scrapedduck)) bad.push('tools/data-state.json에 원본 커밋이 없습니다.');
  for (const f of DATA_FILES) if (!/^[0-9a-f]{64}$/.test(s.files[f])) bad.push(`tools/data-state.json에 ${f}의 해시가 없습니다.`);
  for (const [k, e] of Object.entries(s.events))
    if (linkKey(k) !== k || !obj(e) || !obj(e.auto) || !obj(e.auto.notes) || !['id', 'name', 'type', 'start', 'end', 'detail'].every(x => typeof e[x] === 'string') || !Array.isArray(e.bonus)) bad.push(`tools/data-state.json의 이벤트 기록이 틀립니다: ${k}`);
  return bad;
}
// 파일이 마지막 갱신에서 만든 그대로인지
export const changedFiles = (read, state) => DATA_FILES.filter(f => sha256(read(f)) !== state.files[f]);

/* read(파일) → Buffer, state: 새 상태.
   선택: before(바꾸기 전 데이터), beforeRead(바꾸기 전 파일 → Buffer), pvp({gm, ranks, missing}), src(이벤트 원본 Map), oldState, official(도감번호, 영어 이름) → 공식 이름 */
export function check({ read, state, before, beforeRead, pvp, src, oldState, official }) {
  const bad = checkState(state), ask = [], add = (ok, msg) => { if (!ok) bad.push(msg); };
  if (bad.length) return { bad, ask };
  const need = (ok, text, ...key) => { if (!ok) ask.push({ code: codeOf(...key), text }); };
  const fail = msg => ({ bad: [...bad, msg], ask });
  const frozen = Object.keys(state.frozen);

  // 1. index.html이 부르는 순서대로 실제로 불러온다
  let d;
  try {
    const html = read('index.html').toString();
    const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
    for (const f of ['cpm.js', ...DATA_FILES]) add(scripts.includes(f), `index.html이 ${f}를 부르지 않습니다.`);
    d = loadApp(f => read(f).toString(), scripts);
  } catch (e) { return fail(`JS로 불러오지 못했습니다: ${e.message}`); }
  for (const k of ['POGO_GL', 'POGO_MEGA_ONLY', 'POGO_MEGA_RANKS', 'POGO_EXTRA_POOL', 'POGO_EVENTS', 'POGO_SPRITE_SHEETS', 'POGO_CPM']) if (!Array.isArray(d[k])) return fail(`${k}가 없습니다.`);
  for (const k of ['POGO_LEAGUE_RANKS', 'POGO_MOVES', 'POGO_LEARNSETS', 'POGO_RECS', 'POGO_SPRITE_MAP', 'POGO_FORM_SPRITE_MAP']) if (!d[k] || typeof d[k] !== 'object') return fail(`${k}가 없습니다.`);
  const day = /^\d{4}-\d\d-\d\d$/;
  for (const v of [d.POGO_UPDATED, d.POGO_EVENTS_UPDATED, ...Object.values(d.POGO_LEAGUE_UPDATED || {})]) add(day.test(v), `갱신일 형식이 틀립니다: ${v}`);
  for (const lg of frozen) add((d.POGO_LEAGUE_UPDATED?.[lg] || d.POGO_UPDATED) === state.frozen[lg], `${LEAGUE_KO[lg]}: 유지 중인 데이터의 갱신일이 ${state.frozen[lg]}과 다릅니다.`);

  const text = (v, what) => add(typeof v === 'string' && v.trim() && !/[<>`]|&#|&\w+;|undefined|null/.test(v), `${what}: 비었거나 쓸 수 없는 글자가 있습니다 (${v})`);

  // 2. 포켓몬
  const pool = new Map(), raw = pvp && new Map(pvp.gm.pokemon.map(p => [p.speciesId, p])), rawMoves = pvp && new Map(pvp.gm.moves.map(m => [m.moveId, m]));
  for (const p of [...d.POGO_GL, ...d.POGO_MEGA_ONLY, ...d.POGO_EXTRA_POOL]) {
    add(!pool.has(p.id), `${p.id}: 포켓몬이 중복됩니다.`);
    pool.set(p.id, p);
    add(MON_ID.test(p.id), `포켓몬 id가 틀립니다: ${p.id}`); text(p.ko, `${p.id} 한글 이름`); text(p.en, `${p.id} 영어 이름`);
    add(Array.isArray(p.types) && p.types.length >= 1 && p.types.length <= 2 && new Set(p.types).size === p.types.length && p.types.every(t => TYPES.has(t)), `${p.id}: 타입이 틀립니다 (${p.types}).`);
    add([p.dex, p.atk, p.def, p.hp].every(n => Number.isInteger(n) && n > 0), `${p.id}: 도감번호나 능력치가 틀립니다.`);
    add(typeof p.sh === 'boolean' && typeof p.mg === 'boolean' && Array.isArray(p.pre), `${p.id}: 필수 항목이 없습니다.`);
    for (const x of p.pre || []) { add(Number.isInteger(x.dex), `${p.id}: 전진화체 도감번호가 틀립니다.`); text(x.ko, `${p.id} 전진화체 한글 이름`); text(x.en, `${p.id} 전진화체 영어 이름`); }
    const g = raw?.get(p.id);
    if (g) add(p.dex === g.dex && p.en === g.speciesName && p.atk === g.baseStats.atk && p.def === g.baseStats.def && p.hp === g.baseStats.hp && String(p.types) === String(g.types.filter(t => t !== 'none')), `${p.id}: 이름, 도감번호, 타입, 능력치가 원본과 다릅니다.`);
    if (official) { const o = official(p.dex, p.en); add(o.match && p.ko?.includes(o.ko), `${p.id}: 이름 ${p.ko}/${p.en}이 도감번호 ${p.dex}의 공식 이름 ${o.ko}/${o.en}과 맞지 않습니다.`); }
  }

  // 3. 순위와 추천 기술
  const lists = leagueOf(d), old = before && leagueOf(before), short = [];
  const nameOf = id => pool.get(id)?.ko || [...before?.POGO_GL || [], ...before?.POGO_MEGA_ONLY || [], ...before?.POGO_EXTRA_POOL || []].find(p => p.id === id)?.ko || id;
  d.POGO_GL.forEach((p, i) => add(p.rank === i + 1, `슈퍼리그 ${p.id}: 순위 번호가 ${i + 1}이 아니라 ${p.rank}입니다.`));
  const ids = Object.fromEntries(Object.entries(lists).map(([lg, l]) => [lg, new Set(l.map(x => x[0]))]));
  for (const [lg, ko] of Object.entries(LEAGUE_KO)) {
    const l = lists[lg], kept = frozen.includes(lg), list = !kept && pvp?.ranks[lg];
    if (!Array.isArray(l) || !l.length) { bad.push(`${ko}: 순위가 없습니다.`); continue; }
    add(ids[lg].size === l.length, `${ko}: 순위에 같은 포켓몬이 두 번 있습니다.`);
    l.forEach(([id, s], i) => {
      add(pool.has(id), `${ko}: ${id}의 포켓몬 정보가 없습니다.`);
      add(typeof s === 'number' && s > 0 && s <= 100, `${ko} ${id}: 점수가 틀립니다 (${s}).`);
      add(!i || l[i - 1][1] >= s, `${ko} ${id}: 점수 순서가 뒤바뀌었습니다.`);
    });
    if (list) add(JSON.stringify(l) === JSON.stringify(list.map(r => [r.speciesId, r.score])), `${ko}: 원본 순위와 다릅니다.`);
    if (old?.[lg]?.length && !kept) {
      const was = old[lg], r = l.length / was.length - 1;
      need(Math.abs(r) <= COUNT_LIMIT, `${ko}: 종 수가 ${was.length}종에서 ${l.length}종으로 크게 바뀌었습니다 (${Math.round(r * 100)}%).`, 'count', lg, was.map(x => x[0]).filter(id => !ids[lg].has(id)), l.map(x => x[0]).filter(id => !was.some(x => x[0] === id)));
      // PvPoke가 컵 금지 목록에 직접 적은 포켓몬은 빠지는 것이 맞다
      const cup = pvp?.gm.cups?.find(c => c.name === lg), banned = new Set((cup?.exclude || []).filter(f => f.filterType === 'id' && (!f.leagues || f.leagues.includes(1500))).flatMap(f => f.values));
      const top = was.slice(0, TOP).map(x => x[0]).filter(id => !ids[lg].has(id) && !banned.has(id));
      need(!top.length, `${ko}: ${TOP}위 안에 있던 ${some(top.map(nameOf))}이(가) 순위에서 사라졌습니다.`, 'top', lg, was.slice(0, TOP), l.slice(0, TOP), top);
      const sib = SIBLING[lg];
      if (sib) {
        const before2 = new Set(old[sib].map(x => x[0])), one = was.map(x => x[0]).filter(id => !ids[lg].has(id) && before2.has(id) && ids[sib].has(id));
        need(!one.length, `${ko}: ${some(one.map(nameOf))}이(가) ${LEAGUE_KO[sib]}에는 있는데 여기서만 빠졌습니다.`, 'one', lg, was.filter(x => one.includes(x[0])), lists[sib].filter(x => one.includes(x[0])));
      }
    }
    const recs = d.POGO_RECS[lg] || {}, src2 = list && new Map(list.map(r => [r.speciesId, r.moveset.filter(m => m !== 'none')]));
    add(Object.keys(recs).length === l.length, `${ko}: 추천 기술이 있는 포켓몬 수(${Object.keys(recs).length})가 순위(${l.length})와 다릅니다.`);
    for (const [id] of l) {
      const r = recs[id], set = d.POGO_LEARNSETS[id];
      if (!r || !set) { bad.push(`${ko} ${id}: 추천 기술이나 배우는 기술이 없습니다.`); continue; }
      add(r.length >= 2 && new Set(r).size === r.length, `${ko} ${id}: 추천 기술이 부족하거나 중복됩니다 (${r}).`);
      // 유지하는 리그의 추천은 예전 것이라 지금 배우는 기술과 다를 수 있다
      add(set[0].includes(r[0]) || kept, `${ko} ${id}: 추천 노말어택이 틀립니다 (${r}).`);
      add(r.slice(1).every(m => set[1].includes(m) || extraRec(id, m)) || kept, `${ko} ${id}: 추천 스페셜어택이 배우는 기술에 없습니다 (${r}).`);
      for (const m of r) add(d.POGO_MOVES[m], `${ko} ${id}: 추천 기술 ${m}이 기술 사전에 없습니다.`);
      if (src2) add(String(r) === String(src2.get(id)), `${ko} ${id}: 추천 기술이 원본과 다릅니다.`);
      // 스페셜은 보통 2개, 메가 전용 기술이 있으면 하나 더, 배우는 것이 하나뿐이면 1개다
      const mega = set[1].filter(m => m.endsWith('_PLUS')).length;
      if (!kept && r.length < 1 + Math.min(2, set[1].length - mega) + Math.min(1, mega)) short.push([`${ko} ${nameOf(id)}`, lg, id, before?.POGO_RECS[lg]?.[id] || null, r, set[1]]);
    }
  }
  need(!short.length, `추천 기술의 개수가 평소보다 적은 포켓몬이 ${short.length}건 있습니다 (${some(short.map(x => x[0]))}).`, 'short', short);
  for (const id of pool.keys()) add(Object.values(ids).some(s => s.has(id)), `${id}: 어느 순위에도 없는 포켓몬입니다.`);

  // 4. 기술. 원본에서 기대값을 따로 구해 대조한다
  for (const [id, m] of Object.entries(d.POGO_MOVES)) {
    add(MOVE_ID.test(id), `기술 id가 틀립니다: ${id}`); text(m.n, `기술 ${id} 한글 이름`); text(m.en, `기술 ${id} 영어 이름`);
    add(TYPES.has(m.t), `기술 ${id}: 타입이 틀립니다 (${m.t}).`);
    add(Number.isFinite(m.p) && m.p >= 0 && Number.isFinite(m.e) && m.e > 0, `기술 ${id}: 위력이나 에너지가 틀립니다.`);
    add('tr' in m ? Number.isInteger(m.tr) && m.tr > 0 : m.buf === '' || BUFF.test(m.buf), `기술 ${id}: 턴 수나 효과가 틀립니다 (${m.buf ?? m.tr}).`);
    const g = rawMoves?.get(id);
    if (g) {
      const stages = g.buffs ? (g.buffTarget === 'both' ? [...g.buffsSelf, ...g.buffsOpponent] : g.buffs).filter(Boolean) : [];
      add(m.en === g.name && m.t === g.type && m.p === g.power && m.e === (g.energyGain || g.energy) && ('tr' in m ? m.tr === g.turns : String((m.buf.match(/[+-]\d/g) || []).map(Number)) === String(stages)), `기술 ${id}: 원본과 다릅니다.`);
    }
  }
  let had = 0;
  const gone = [];
  for (const [id, set] of Object.entries(d.POGO_LEARNSETS)) {
    add(pool.has(id), `배우는 기술의 ${id}가 포켓몬 목록에 없습니다.`);
    if (set.length !== 3 || !set[0].length || !set[1].length) { bad.push(`${id}: 배우는 기술이 비었습니다.`); continue; }
    for (const m of set.flat()) add(d.POGO_MOVES[m], `${id}: 기술 ${m}이 기술 사전에 없습니다.`);
    for (const m of set[0]) add(!d.POGO_MOVES[m] || 'tr' in d.POGO_MOVES[m], `${id}: ${m}은 노말어택이 아닙니다.`);
    for (const m of set[1]) add(!d.POGO_MOVES[m] || !('tr' in d.POGO_MOVES[m]), `${id}: ${m}은 스페셜어택이 아닙니다.`);
    add(set[2].every(m => set[0].includes(m) || set[1].includes(m)), `${id}: 레거시 기술이 배우는 기술에 없습니다.`);
    const g = raw?.get(id);
    if (g) {
      const charged = [...g.chargedMoves, ...g.extraChargedMoves || []].filter(m => rawMoves.get(m)?.energy > 0), all = [...g.fastMoves, ...charged];
      add(sameSet(set[0], g.fastMoves) && sameSet(set[1], charged), `${id}: 배우는 기술이 원본과 다릅니다.`);
      add(sameSet(set[2], [...g.eliteMoves || [], ...g.legacyMoves || []].filter(m => all.includes(m))), `${id}: 레거시 기술이 원본과 다릅니다.`);
    }
    for (const m of before?.POGO_LEARNSETS[id]?.[2] || []) { had++; if (!set[2].includes(m)) gone.push(`${id} ${m}`); }
  }
  need(gone.length <= had * LEGACY_LIMIT, `레거시 기술 ${had}개 중 ${gone.length}개가 한꺼번에 사라졌습니다.`, 'legacy', had, gone);

  // 5. 그림
  const cells = new Set();
  for (const s of d.POGO_SPRITE_SHEETS) {
    let size = null;
    try { size = webpSize(read(s.file)); } catch { /* 아래에서 알린다 */ }
    add(size && size[0] === s.cols * CELL && size[1] === s.rows * CELL, `${s.file}: 그림 파일이 없거나 크기가 칸 수와 다릅니다 (${size}).`);
    for (let i = 0; i < s.cols * s.rows; i++) cells.add(s.start + i);
  }
  for (const [k, v] of Object.entries(d.POGO_SPRITE_MAP)) add(cells.has(v), `그림 ${k}: 칸 번호 ${v}가 시트 밖입니다.`);
  for (const [k, v] of Object.entries(d.POGO_FORM_SPRITE_MAP)) add(v === -1 || cells.has(v), `그림 ${k}: 칸 번호 ${v}가 시트 밖입니다.`); // -1은 그림 없음

  // 6. 이벤트
  const T = /^\d{4}-\d\d-\d\d \d\d:\d\d$/, links = new Set();
  add(d.POGO_EVENTS.length > 0, '이벤트가 하나도 없습니다.');
  add(JSON.stringify([d.POGO_EVENTS_UPDATED, d.POGO_EVENTS]) === JSON.stringify([state.approved.updated, state.approved.events]), '이벤트가 tools/data-state.json에 확인된 목록과 다릅니다.');
  const words = e => JSON.stringify([e.name, e.nameEn, e.typeKo, e.typeEn, e.notes, e.notesEn]);
  for (const e of d.POGO_EVENTS) {
    const w = `이벤트 ${e.name || e.link}`, key = linkKey(e.link);
    text(e.name, `${w} 이름`); text(e.nameEn, `${w} 영어 이름`); text(e.type, `${w} 종류`); text(e.typeKo, `${w} 종류 이름`); text(e.typeEn, `${w} 영어 종류 이름`);
    const real = t => T.test(t) && !isNaN(Date.parse(t.replace(' ', 'T') + ':00Z')) && new Date(t.replace(' ', 'T') + ':00Z').toISOString().slice(0, 16).replace('T', ' ') === t;
    add(real(e.start) && real(e.end), `${w}: 시각 형식이 틀립니다 (${e.start} ~ ${e.end}).`);
    add(e.start < e.end, `${w}: 종료가 시작보다 빠르거나 같습니다 (${e.start} ~ ${e.end}).`);
    add(e.startDate === e.start?.slice(0, 10) && e.endDate === e.end?.slice(0, 10), `${w}: 날짜와 시각이 다릅니다.`);
    add(key, `${w}: 원문 링크가 없습니다.`);
    add(!links.has(key), `${w}: 같은 이벤트가 두 번 있습니다.`); links.add(key);
    add(Array.isArray(e.notes) && Array.isArray(e.notesEn) && e.notes.length === e.notesEn.length, `${w}: 한글과 영어 요약의 개수가 다릅니다.`);
    for (const n of [...e.notes || [], ...e.notesEn || []]) text(n, `${w} 요약`);
    const s = src?.get(key)?.s, st = state.events[key], was = before?.POGO_EVENTS.find(x => linkKey(x.link) === key);
    if (s && st?.id === s.id) for (const k of ['start', 'end']) // 이번에 새로 넣었거나 바뀐 시각만 원본과 맞춰 본다
      if (s[k] && st[k] === s[k] && (!was || was[k] !== e[k] || oldState?.events[key]?.id !== s.id)) add(e[k] === kstByZone(s[k]), `${w}: 한국 시간 변환이 원본과 맞지 않습니다.`);
    // 새로 넣었거나 문구가 바뀐 이벤트는 이름과 요약이 모두 같은 원문에서 와야 한다
    if (s && (!was || words(was) !== words(e))) add(JSON.stringify([e.notes, e.notesEn]) === JSON.stringify([eventNotes(s).notes, eventNotes(s).notesEn]) && e.typeEn === eventType(s).typeEn && (s.name === e.nameEn || s.name.startsWith(`${e.nameEn} | `)), `${w}: 이름이나 요약이 이 이벤트의 원문과 맞지 않습니다.`);
  }

  // 7. 파일 크기
  if (beforeRead) for (const [f, [lo, hi]] of Object.entries(SIZE)) {
    const x = beforeRead(f), y = read(f), a = x.length, b = y.length;
    need(b >= a * lo && b <= a * hi, `${f}: 크기가 ${a}바이트에서 ${b}바이트로 크게 바뀌었습니다.`, 'size', f, sha256(undated(x)), sha256(undated(y)));
  }
  return { bad, ask };
}
