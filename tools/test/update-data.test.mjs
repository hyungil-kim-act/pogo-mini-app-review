// 실행: node --test tools/test/update-data.test.mjs   (네트워크 필요 없음)
// 지금 앱 데이터로 가짜 원본을 만들어, 실제 명령과 같은 경로로 돌려 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../update-data.mjs';
import { loadApp, renderMoves, renderData, renderEvents, renderLeagues, renderSprites } from '../lib/app-files.mjs';
import { check as fullCheck, webpSize, kstByZone, sha256 } from '../lib/check.mjs';
import { appTime, realTime, linkKey } from '../lib/events.mjs';
import { makeNames, eventName, bonus } from '../lib/names.mjs';
import { Unreachable, LEAGUE_FILES, LEAGUE_KO } from '../lib/sources.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = ['index.html', 'cpm.js', 'data.js', 'leagues.js', 'moves.js', 'events.js', 'sprite-sheets.js', 'sprites-1.webp', 'sprites-2.webp', 'tools/data-state.json'];
const DAY = 86400000, NOW = Date.parse('2027-01-01T00:00:00Z'), SHA = 'a'.repeat(40);
const STATE0 = JSON.parse(fs.readFileSync(path.join(REPO, 'tools/data-state.json')));
const check = o => { const r = fullCheck({ state: STATE0, ...o }); return [...r.bad, ...r.ask.map(a => a.text)]; };
const DATA = ['data.js', 'leagues.js', 'moves.js', 'events.js', 'sprite-sheets.js'];
const readState = root => JSON.parse(fs.readFileSync(path.join(root, 'tools/data-state.json')));
// 지금 파일의 해시로 상태를 맞춘다
function seal(root, f = () => {}) {
  const s = readState(root); f(s);
  const d = load(root); s.approved = { updated: d.POGO_EVENTS_UPDATED, events: d.POGO_EVENTS };
  s.files = Object.fromEntries(DATA.map(x => [x, sha256(fs.readFileSync(path.join(root, x)))]));
  fs.writeFileSync(path.join(root, 'tools/data-state.json'), JSON.stringify(s));
}
const clone = v => JSON.parse(JSON.stringify(v));
const load = root => loadApp(f => fs.readFileSync(path.join(root, f), 'utf8'));

function tempDir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pogo-data-'));
  const clean = () => fs.rmSync(root, { recursive: true, force: true });
  if (t) t.after(clean); else process.once('exit', clean);
  return root;
}
function sandbox() {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'tools'));
  for (const f of FILES) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  const d = load(root); // 유지 중인 리그가 있어도 같은 상태에서 시작한다
  delete d.POGO_LEAGUE_UPDATED;
  fs.writeFileSync(path.join(root, 'leagues.js'), renderLeagues(d));
  seal(root, s => { s.frozen = {}; });
  return root;
}
const snapshot = root => Object.fromEntries(FILES.map(f => [f, fs.readFileSync(path.join(root, f)).toString('base64')]).concat([['목록', fs.readdirSync(root).sort().join()]]));

// 앱 데이터를 거꾸로 돌려 원본 모양으로 만든다
const app = load(REPO), app0 = clone(app);
const ev = (id, name, eventType, start, end, extraData = {}) => ({ eventID: id, name, eventType, heading: 'Event', link: `https://leekduck.com/events/${id}/`, image: '', start, end, extraData });
const EVENTS = [
  ev('t-local', 'Bulbasaur Spotlight Hour', 'pokemon-spotlight-hour', '2027-01-07T18:00:00.000', '2027-01-07T19:00:00.000', { spotlight: { bonus: '2× Catch Candy' } }),
  ev('t-battle', 'Great League: Mega Edition and Fighting Cup: Great League Edition | Daydream Destinations', 'go-battle-league', '2027-01-05T21:00:00.000Z', '2027-01-12T21:00:00.000Z'),
  ev('t-tour', 'Pokémon GO Tour: Alola - Los Angeles 2027', 'pokemon-go-tour', '2027-02-19T17:00:00.000Z', '2027-02-22T01:00:00.000Z'),
  ev('t-long', 'Some Unknown Festival', 'event', '2027-01-20T10:00:00.000', '2027-01-25T20:00:00.000'),
  ev('t-cd', 'February Community Day', 'community-day', '2027-02-06T14:00:00.000', '2027-02-06T17:00:00.000')
];
function sources() {
  const pair = x => [/공격 ([+-]\d)/, /방어 ([+-]\d)/].map(re => Number(re.exec(x)?.[1] || 0));
  const buffs = m => {
    if (!m.buf) return {};
    if (m.buf.includes(' · ')) { const [a, b] = m.buf.split(' · ').map(pair); return { buffs: a, buffsSelf: a, buffsOpponent: b, buffTarget: 'both', buffApplyChance: '1' }; }
    return { buffs: pair(m.buf), buffTarget: m.buf.startsWith('자신') ? 'self' : 'opponent', buffApplyChance: String((/\((\d+)%\)/.exec(m.buf)?.[1] || 100) / 100) };
  };
  const moves = Object.entries(app0.POGO_MOVES).map(([id, m]) => ({ moveId: id, name: m.en, type: m.t, power: m.p, turns: m.tr || 1, energy: 'tr' in m ? 0 : m.e, energyGain: 'tr' in m ? m.e : 0, ...buffs(m) }));
  const all = [...app0.POGO_MEGA_ONLY, ...app0.POGO_GL, ...app0.POGO_EXTRA_POOL];
  const pokemon = all.map(p => { const [f, c, l] = app0.POGO_LEARNSETS[p.id]; return { dex: p.dex, speciesName: p.en, speciesId: p.id, baseStats: { atk: p.atk, def: p.def, hp: p.hp }, types: [...p.types, 'none'].slice(0, 2), fastMoves: f, chargedMoves: c, eliteMoves: l, tags: [p.sh ? 'shadow' : 'shadoweligible', ...p.mg ? ['mega'] : []] }; });
  const lists = { gl: app0.POGO_GL.map(p => [p.id, p.score]), mega: app0.POGO_MEGA_RANKS, ...app0.POGO_LEAGUE_RANKS };
  const ranks = Object.fromEntries(Object.entries(lists).map(([lg, l]) => [lg, l.map(([id, score]) => ({ speciesId: id, score, moveset: [...app0.POGO_RECS[lg][id]], moves: { fastMoves: [], chargedMoves: [] } }))]));
  return { gm: { pokemon, moves, formats: [{ cup: 'holiday' }] }, ranks, events: clone(EVENTS) };
}
const CSVS = {
  pokemon_species: 'id,evolves_from_species_id\n1,\n2,1\n3,2\n25,\n9999,\n',
  pokemon_species_names: 'pokemon_species_id,local_language_id,name\n1,3,이상해씨\n1,9,Bulbasaur\n2,3,이상해풀\n2,9,Ivysaur\n3,3,이상해꽃\n3,9,Venusaur\n25,3,피카츄\n25,9,Pikachu\n9999,3,새포켓몬\n9999,9,Newmon\n',
  move_names: 'move_id,local_language_id,name\n1,3,기가드레인\n1,9,Giga Drain\n2,3,웨더볼\n2,9,Weather Ball\n',
  pokemon_forms: 'id,identifier,is_default\n1,bulbasaur,1\n2,pikachu-libre,0\n', pokemon_form_names: 'pokemon_form_id,local_language_id,form_name,pokemon_name\n2,3,"마스크드, 피카츄",\n',
  types: 'id,identifier\n1,fire\n', type_names: 'type_id,local_language_id,name\n1,3,불꽃\n'
};
// broken: 주소 일부 → 돌려줄 글자, null(404), Error
const server = (s, broken = {}) => async url => {
  for (const [k, v] of Object.entries(broken)) if (url.includes(k)) { if (v instanceof Error) throw v; return v; }
  if (url.includes('info/refs')) return `${SHA} refs/heads/master\n${SHA} refs/heads/data\n`;
  if (url.endsWith('gamemaster.json')) return JSON.stringify(s.gm);
  if (url.endsWith('events.json')) return JSON.stringify(s.events);
  const lg = Object.keys(LEAGUE_FILES).find(l => url.endsWith(`/${LEAGUE_FILES[l]}.json`));
  if (lg) return JSON.stringify(s.ranks[lg]);
  return CSVS[/csv\/(\w+)\.csv$/.exec(url)[1]];
};
// 막힌 항목의 확인번호
async function codes(root, get) { return ((await go(root, get, ['--dry-run'])).out.match(/다시 실행합니다: (\S+)/) || [])[1] || ''; }
async function go(root, get, args = [], more = {}) {
  const out = [];
  const code = await run({ root, get, args, now: NOW, log: s => out.push(s), ...more });
  return { code, out: out.join('\n') };
}
// 가짜 원본의 이벤트로 앱과 상태를 맞춘 상태에서 시작한다
// (준비는 한 번만 하고 테스트마다 복사해 쓴다)
let base;
async function ready(t) {
  base ||= prepare();
  const { root: from, first } = await base, root = tempDir(t);
  fs.cpSync(from, root, { recursive: true });
  return { root, s: sources(), first };
}
async function prepare() {
  const root = sandbox(), s = sources();
  fs.writeFileSync(path.join(root, 'events.js'), renderEvents({ POGO_EVENTS_UPDATED: '2026-12-27', POGO_EVENTS: [
    { name: '손으로 넣은 행사', type: 'go-tour', typeKo: 'GO 투어', start: '2027-02-19 10:00', end: '2027-02-28 18:00', startDate: '2027-02-19', endDate: '2027-02-28', notes: ['손 요약'.padEnd(1500, '.')], link: 'https://pogomate.com/x', typeEn: 'GO Tour', nameEn: 'Manual', notesEn: ['Manual note'] }] }));
  seal(root, x => { x.events = {}; x.sources = { pvpoke: SHA, scrapedduck: SHA }; });
  const first = await go(root, server(s), ['--accept', await codes(root, server(s))]); // 가짜 원본이라 events.js 크기가 크게 달라진다
  assert.equal(first.code, 0, first.out);
  return { root, first };
}
const edit = (root, f) => { const d = load(root); f(d); fs.writeFileSync(path.join(root, 'events.js'), renderEvents(d)); };
// 사람이 고친 것을 확인번호로 받아들인다
const approve = async (root, get, more) => go(root, get, ['--accept', await codes(root, get)], more);
const event = (s, id) => s.events.find(e => e.eventID === id);
const official = {}; // 도감번호 → 공식 이름 (앱 데이터에서 거꾸로 구한다)
for (const p of [...app0.POGO_MEGA_ONLY, ...app0.POGO_GL, ...app0.POGO_EXTRA_POOL]) (official[p.dex] ||= []).push(p);
const common = l => { const s = [...l].sort((a, b) => a.length - b.length)[0]; for (let n = s.length; n; n--) for (let i = 0; i + n <= s.length; i++) if (l.every(x => x.includes(s.slice(i, i + n).trim()))) return s.slice(i, i + n).trim(); };
CSVS.pokemon_species_names += Object.entries(official).filter(([d]) => !['1', '2', '3', '25'].includes(d)).map(([d, l]) => `${d},3,${common(l.map(p => p.ko))}\n${d},9,${l[0].en.split(' (')[0]}\n`).join('');
const find = (root, id) => load(root).POGO_EVENTS.find(e => e.link.includes(id));

test('지금 저장소의 파일은 검사를 통과한다', () => {
  assert.deepEqual(check({ read: f => fs.readFileSync(path.join(REPO, f)) }), []);
});
test('같은 데이터를 다시 쓰면 파일이 한 글자도 바뀌지 않는다', () => {
  const same = (f, t) => assert.equal(t, fs.readFileSync(path.join(REPO, f), 'utf8'), f);
  same('data.js', renderData(app)); same('leagues.js', renderLeagues(app)); same('moves.js', renderMoves(app)); same('events.js', renderEvents(app));
});
test('시각: Z만 KST로 바꾸고 나머지는 그대로', () => {
  for (const [a, b] of [['2026-12-29T21:00:00.000Z', '2026-12-30 06:00'], ['2026-12-31T15:00:00.000Z', '2027-01-01 00:00'], ['2027-01-02T14:00:00.000', '2027-01-02 14:00']]) {
    assert.equal(appTime(a), b); assert.equal(kstByZone(a), b);
  }
  assert.deepEqual(['2027-02-29T10:00:00.000', '2028-02-29T10:00:00.000', '2027-01-01T24:00:00.000Z', '2027-04-31T00:00:00.000'].map(realTime), [false, true, false, false]);
});
test('새 이벤트: 번역, 시각, 혜택, 영어로 남긴 것 알림', async t => {
  const { root, first } = await ready(t);
  assert.match(first.out, /바뀐 앱 파일: events\.js/); // 같은 순위 원본에서는 순위 파일이 바뀌지 않는다
  const spot = find(root, 't-local');
  assert.deepEqual([spot.name, spot.start, spot.notes, spot.notesEn], ['이상해씨 스포트라이트 아워', '2027-01-07 18:00', ['포획 사탕 2배'], ['2× Catch Candy']]);
  const battle = find(root, 't-battle');
  assert.deepEqual([battle.name, battle.nameEn, battle.start, battle.end, battle.notes], ['슈퍼 메가 · 파이팅컵 (슈퍼)', 'Great League: Mega Edition and Fighting Cup: Great League Edition', '2027-01-06 06:00', '2027-01-13 06:00', []]);
  const tour = find(root, 't-tour'); // 회차 표시는 type과 매일 같은 시작·종료 시각으로 정해진다
  assert.deepEqual([tour.type, tour.start, tour.end], ['pokemon-go-tour', '2027-02-20 02:00', '2027-02-22 10:00']);
  assert.equal(find(root, 't-long').name, 'Some Unknown Festival');
  assert.match(first.out, /Some Unknown Festival: 한글로 옮기지 못해/);
  assert.equal(find(root, 'pogomate').name, '손으로 넣은 행사');
});
test('바뀐 것이 없으면 파일을 건드리지 않는다', async t => {
  const { root, s } = await ready(t), a = snapshot(root), m = fs.statSync(path.join(root, 'data.js')).mtimeMs;
  const r = await go(root, server(s), [], { now: NOW + DAY });
  assert.equal(r.code, 0); assert.match(r.out, /바뀐 앱 파일: 없음/);
  assert.deepEqual(snapshot(root), a); assert.equal(fs.statSync(path.join(root, 'data.js')).mtimeMs, m);
});
const keepUse = out => /그대로 맞으면 확인번호 (\w{8}), 새 원본대로 .* 확인번호 (\w{8})/.exec(out).slice(1);
test('사람이 고친 이름과 요약은 지키고, 원본이 바뀌면 확인 목록에 남긴다', async t => {
  const { root, s } = await ready(t);
  edit(root, d => { const e = d.POGO_EVENTS.find(x => x.link.includes('t-long')); e.name = '사람이 고친 축제'; e.notes = ['직접 쓴 요약']; e.notesEn = ['Hand note']; });
  assert.equal((await approve(root, server(s))).code, 0);
  s.events.find(e => e.eventID === 't-long').name = 'Some Unknown Festival 2';
  s.events.find(e => e.eventID === 't-cd').name = 'Pikachu Community Day'; // 자동으로 만든 이름은 따라간다
  let r = await go(root, server(s));
  assert.equal(r.code, 0, r.out);
  assert.equal(find(root, 't-long').name, '사람이 고친 축제'); assert.deepEqual(find(root, 't-long').notes, ['직접 쓴 요약']);
  assert.equal(find(root, 't-cd').name, '피카츄 커뮤니티 데이');
  assert.equal(find(root, 't-long').nameEn, 'Some Unknown Festival'); // 한 묶음이라 영문 이름만 따라가지 않는다
  r = await go(root, server(s)); assert.match(r.out, /사람이 고친 축제: 사람이 고친 문구가 있는데/); // 확인할 때까지 남는다
  assert.equal((await go(root, server(s), ['--accept', keepUse(r.out)[0]])).code, 0);
  r = await go(root, server(s)); assert.doesNotMatch(r.out, /보류했습니다/); assert.equal(find(root, 't-long').name, '사람이 고친 축제');
});
test('시간이 바뀌면 따라가고, 사람이 고친 시간은 지킨다', async t => {
  const { root, s } = await ready(t);
  edit(root, d => { const e = d.POGO_EVENTS.find(x => x.link.includes('t-long')); e.end = '2027-01-26 20:00'; e.endDate = '2027-01-26'; });
  assert.equal((await approve(root, server(s))).code, 0);
  s.events.find(e => e.eventID === 't-long').end = '2027-01-27T20:00:00.000';
  s.events.find(e => e.eventID === 't-battle').end = '2027-01-13T21:00:00.000Z';
  const r = await go(root, server(s));
  assert.equal(r.code, 0, r.out);
  assert.equal(find(root, 't-long').end, '2027-01-26 20:00'); assert.match(r.out, /원본의 종료 시각 바뀜/);
  assert.equal(find(root, 't-battle').end, '2027-01-14 06:00');
  const d = load(root);
  assert.equal(d.POGO_EVENTS_UPDATED, '2027-01-01'); assert.equal(d.POGO_UPDATED, app0.POGO_UPDATED); // 순위는 그대로다
});
test('원본에서 일찍 사라진 이벤트는 지우지 않고 알리고, 사람이 지운 것은 되살리지 않는다', async t => {
  const { root, s } = await ready(t);
  edit(root, d => { d.POGO_EVENTS = d.POGO_EVENTS.filter(e => !e.link.includes('t-cd')); });
  assert.equal((await approve(root, server(s))).code, 0);
  s.events = s.events.filter(e => e.eventID !== 't-long');
  const r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.ok(find(root, 't-long')); assert.match(r.out, /끝나기 전에 원본에서 사라짐/); assert.equal(find(root, 't-cd'), undefined);
});
test('날짜가 비었거나 거꾸로인 새 이벤트는 넣지 않고 알린다', async t => {
  const { root, s } = await ready(t);
  s.events.push(ev('t-null', 'No Date', 'event', null, null), ev('t-back', 'Backwards', 'event', '2027-02-02T10:00:00.000', '2027-02-01T10:00:00.000'));
  const r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.equal(find(root, 't-null'), undefined); assert.equal(find(root, 't-back'), undefined);
  assert.match(r.out, /No Date: 날짜가 아직 없어/); assert.match(r.out, /Backwards: 종료가 시작보다 빨라/);
});
test('새 포켓몬, 폼, 기술: 그림이 없으면 자리 표시로 두고 알린다', async t => {
  const { root, s } = await ready(t);
  const base = { baseStats: { atk: 1, def: 1, hp: 1 }, types: ['fire', 'none'], fastMoves: ['EMBER'], chargedMoves: ['GIGA_DRAIN', 'WEATHER_BALL_X'], tags: [] };
  s.gm.pokemon.push({ ...base, dex: 9999, speciesId: 'newmon', speciesName: 'Newmon' }, { ...base, dex: 25, speciesId: 'pikachu_libre', speciesName: 'Pikachu (Libre)' });
  s.gm.moves.push({ moveId: 'GIGA_DRAIN', name: 'Giga Drain', type: 'grass', power: 50, energy: 50, energyGain: 0, buffs: [0, -1], buffTarget: 'opponent', buffApplyChance: '.125' }, { moveId: 'WEATHER_BALL_X', name: 'Weather Ball (Fire)', type: 'fire', power: 50, energy: 50, energyGain: 0 });
  for (const id of ['newmon', 'pikachu_libre']) s.ranks.gl.push({ speciesId: id, score: 1, moveset: ['EMBER', 'GIGA_DRAIN', 'WEATHER_BALL_X'], moves: { fastMoves: [], chargedMoves: [] } });
  const r = await go(root, server(s));
  assert.equal(r.code, 0, r.out);
  const d = load(root), p = d.POGO_GL.slice(-2);
  assert.deepEqual(p.map(x => x.ko), ['새포켓몬', '마스크드, 피카츄']); assert.deepEqual(p[0].types, ['fire']);
  assert.equal(d.POGO_FORM_SPRITE_MAP.pikachu_libre, -1); assert.match(r.out, /새포켓몬: 그림이 없어/); assert.match(r.out, /마스크드, 피카츄: 그림이 없어/);
  assert.equal(d.POGO_MOVES.GIGA_DRAIN.n, '기가드레인'); assert.equal(d.POGO_MOVES.GIGA_DRAIN.buf, '상대 방어 -1 (12%)'); assert.equal(d.POGO_MOVES.WEATHER_BALL_X.n, '웨더볼(불꽃)');
  assert.deepEqual(Object.keys(d.POGO_MOVES).slice(-2), ['GIGA_DRAIN', 'WEATHER_BALL_X']);
  assert.equal(d.POGO_UPDATED, '2027-01-01');
});
test('홀리데이 컵이 원본에서 사라지면 기존 순위와 갱신일을 유지한다', async t => {
  const { root, s } = await ready(t), was = load(root);
  s.ranks.gl[0].score += 0.1;
  const r = await go(root, server(s, { '/holiday/': null }));
  assert.equal(r.code, 0, r.out);
  const d = load(root);
  assert.deepEqual(d.POGO_LEAGUE_RANKS.holiday, was.POGO_LEAGUE_RANKS.holiday); assert.deepEqual(d.POGO_RECS.holiday, was.POGO_RECS.holiday);
  assert.equal(d.POGO_UPDATED, '2027-01-01'); assert.deepEqual(d.POGO_LEAGUE_UPDATED, { holiday: was.POGO_UPDATED });
  assert.match(r.out, /홀리데이 컵: PvPoke에서 끝나거나 사라져/);
  const again = await go(root, server(s, { '/holiday/': null }), [], { now: NOW + DAY });
  assert.match(again.out, /바뀐 앱 파일: 없음/);
  const back = await go(root, server(s), [], { now: NOW + DAY });
  assert.equal(back.code, 0); assert.equal(load(root).POGO_LEAGUE_UPDATED, undefined);
});
test('한쪽 원본에만 연결하지 못하면 다른 쪽만 갱신하고 갱신일도 그쪽만 바뀐다', async t => {
  const { root, s } = await ready(t), was = snapshot(root), before = load(root);
  s.ranks.gl[0].score += 0.1; s.events[0].end = '2027-01-07T20:00:00.000';
  const r = await go(root, server(s, { ScrapedDuck: new Unreachable('x') }));
  assert.equal(r.code, 0, r.out); assert.match(r.out, /\[주의\][^]*이벤트/);
  const d = load(root);
  assert.equal(snapshot(root)['events.js'], was['events.js']); assert.equal(d.POGO_UPDATED, '2027-01-01');
  const r2 = await go(root, server(s, { pvpoke: new Unreachable('x') }), [], { now: NOW + DAY });
  assert.equal(r2.code, 0, r2.out); assert.equal(load(root).POGO_EVENTS_UPDATED, '2027-01-02'); assert.equal(load(root).POGO_UPDATED, '2027-01-01');
  assert.notEqual(before.POGO_GL[0].score, d.POGO_GL[0].score);
});

// ---- 막혀야 하는 경우: 끝난 코드가 1이고 모든 파일이 그대로여야 한다 ----
const FAIL = {
  '네트워크 끊김': [() => {}, { http: new Unreachable('ENOTFOUND') }, /모두 확인하지 못했습니다/],
  '순위의 깨진 JSON': [() => {}, { 'mega/overall/rankings-1500': '[{"speciesId":' }, /깨진 JSON/],
  '이벤트의 깨진 JSON': [() => {}, { 'events.json': '<html>' }, /깨진 JSON/],
  '정규 리그 파일이 없음': [() => {}, { 'all/overall/rankings-10000': null }, /원본 파일이 없습니다/],
  '순위 비어 있음': [s => { s.ranks.ml = []; }, {}, /마스터리그: 원본 순위가 비었/],
  '없는 추천 기술': [s => { s.ranks.ml[3].moveset[1] = 'NO_SUCH_MOVE'; }, {}, /NO_SUCH_MOVE/],
  '없는 배우는 기술': [s => { s.gm.pokemon[0].fastMoves = ['NO_SUCH_MOVE']; }, {}, /NO_SUCH_MOVE/],
  '배우지 않는 추천 기술': [s => { s.gm.pokemon.find(p => p.speciesId === s.ranks.gl[0].speciesId).chargedMoves = ['ACID_SPRAY']; }, {}, /배우는 기술에 없습니다/],
  '추천 기술 중복': [s => { const m = s.ranks.gl[0].moveset; m[2] = m[1]; }, {}, /추천 기술이 중복/],
  '추천 노말어택이 빠짐': [s => { s.ranks.gl[0].moveset.shift(); }, {}, /추천 기술이 배우는 기술에 없습니다/],
  '레거시 형식 변경': [s => { s.gm.pokemon[0].eliteMoves = { a: 1 }; }, {}, /형식이 바뀌었습니다/],
  '버프에 태그': [s => { s.gm.moves.find(m => m.buffs).buffs = ['<img src=x onerror=alert(1)>', 0]; }, {}, /버프/],
  '버프 확률에 태그': [s => { s.gm.moves.find(m => m.buffs).buffApplyChance = '<b>'; }, {}, /버프/],
  '포켓몬 id에 백틱': [s => { s.gm.pokemon[0].speciesId = 'a`;alert(1);`'; }, {}, /쓸 수 없는 글자/],
  '기술 id에 특수문자': [s => { s.gm.moves[0].moveId = 'A${1}'; }, {}, /쓸 수 없는 글자/],
  '도감번호만 다른 포켓몬': [s => { s.gm.pokemon.find(p => p.speciesId === s.ranks.gl[0].speciesId).dex = 25; }, {}, /서로 다른 포켓몬/],
  '이벤트 원본이 빈 목록': [s => { s.events = []; }, {}, /비었습니다/],
  '달력에 없는 날짜': [s => { s.events[0].start = '2027-02-29T10:00:00.000'; }, {}, /없는 날짜/],
  '순위 중복': [s => { s.ranks.gl[5] = clone(s.ranks.gl[4]); }, {}, /두 번|중복/],
  '점수 순서': [s => { s.ranks.gl[5].score = 99; }, {}, /점수 순서/],
  '모르는 타입': [s => { s.gm.pokemon[0].types = ['sound']; }, {}, /타입이 틀립니다/],
  '능력치 없음': [s => { delete s.gm.pokemon[0].baseStats; }, {}, /능력치/],
  '시각 형식 변경': [s => { s.events[0].start = 'Jan 7, 2027 6:00 PM'; }, {}, /시각 형식이 바뀌었거나/],
  '시간대 표기 변경': [s => { s.events[0].start = '2027-01-07T18:00:00+09:00'; }, {}, /시각 형식이 바뀌었거나/],
  '이벤트 필드 없음': [s => { delete s.events[0].name; }, {}, /name 없음/],
  '이벤트 이름에 태그': [s => { s.events[0].name = '<img src=x onerror=alert(1)>'; }, {}, /쓸 수 없는 글자/]
};
for (const [name, [breakIt, broken, why]] of Object.entries(FAIL)) test(`중단: ${name}`, async t => {
  const { root, s } = await ready(t), a = snapshot(root);
  s.ranks.mega[0].score += 0.1; s.events[1].end = '2027-01-13T21:00:00.000Z'; // 정상적인 변화도 함께 있어야 한다
  breakIt(s);
  const r = await go(root, server(s, broken));
  assert.equal(r.code, 1, r.out); assert.match(r.out, why); assert.match(r.out, /기존 파일은 바꾸지 않았습니다/);
  assert.deepEqual(snapshot(root), a);
});
test('중단: 파일을 바꾸다 실패하면 모두 되돌린다', async t => {
  const { root, s } = await ready(t), a = snapshot(root);
  s.ranks.gl[0].score += 0.1; s.events[0].end = '2027-01-07T20:00:00.000';
  let n = 0;
  const r = await go(root, server(s), [], { io: { rename: (x, y) => { if (++n === 3) throw new Error('디스크 오류'); fs.renameSync(x, y); } } });
  assert.equal(r.code, 1); assert.match(r.out, /원래대로 되돌렸습니다/); assert.deepEqual(snapshot(root), a);
});
test('중단: 되돌리지도 못하면 파일이 섞였다고 사실대로 알리고, 다음 실행은 시작하지 않는다', async t => {
  const { root, s } = await ready(t);
  s.ranks.gl[0].score += 0.1; s.events[0].end = '2027-01-07T20:00:00.000';
  let n = 0;
  const io = { rename: (x, y) => { if (++n === 3) throw new Error('디스크 오류'); fs.renameSync(x, y); }, copy: () => { throw new Error('복사 실패'); } };
  const r = await go(root, server(s), [], { io });
  assert.equal(r.code, 1); assert.match(r.out, /섞였을 수 있습니다/); assert.doesNotMatch(r.out, /기존 파일은 바꾸지 않았습니다/);
  assert.equal((await go(root, server(s), ['--check'])).code, 1);
});
test('동시에 두 번 실행하면 하나만 진행한다', async t => {
  const { root, s } = await ready(t);
  s.ranks.gl[0].score += 0.1;
  const [a, b] = await Promise.all([go(root, server(s)), go(root, server(s))]);
  assert.deepEqual([a.code, b.code].sort(), [0, 1]); assert.match(a.out + b.out, /다른 갱신이 실행 중/);
  assert.equal((await go(root, server(s), ['--check'])).code, 0);
});

// ---- 사람 확인이 필요한 경우: 코드 2, 파일 그대로, 확인번호를 넣으면 통과 ----
const drop = (s, lg, id) => { s.ranks[lg] = s.ranks[lg].filter(r => r.speciesId !== id); };
const ASK = {
  '종 수 급감': [s => { for (const l of ['gl', 'mega']) s.ranks[l] = s.ranks[l].slice(0, 900); }, /슈퍼리그: 종 수가/],
  '1위가 두 리그에서 사라짐': [s => { const id = s.ranks.gl[0].speciesId; drop(s, 'gl', id); drop(s, 'mega', id); }, /위 안에 있던/],
  '낮은 순위가 한 리그에서만 빠짐': [s => drop(s, 'gl', s.ranks.gl[500].speciesId), /여기서만 빠졌습니다/],
  '레거시 전체 소실': [s => { for (const p of s.gm.pokemon) { delete p.eliteMoves; delete p.legacyMoves; } }, /레거시 기술 \d+개 중 \d+개가/],
  '추천 스페셜 하나가 빠짐': [s => { s.ranks.gl.find(r => r.moveset.length === 3).moveset.pop(); }, /개수가 평소보다 적은/],
  '종료 시각의 Z만 사라짐': [s => { event(s, 't-battle').end = '2027-01-12T21:00:00.000'; }, /시간대 표기가 달라졌습니다/],
  '정확히 9시간 이동': [s => { event(s, 't-battle').end = '2027-01-13T06:00:00.000Z'; }, /정확히 9시간/],
  '이벤트가 한꺼번에 사라짐': [s => { s.events = s.events.slice(0, 1); }, /한꺼번에 사라졌습니다/]
};
for (const [name, [breakIt, why]] of Object.entries(ASK)) test(`사람 확인: ${name}`, async t => {
  const { root, s } = await ready(t), a = snapshot(root);
  breakIt(s);
  const r = await go(root, server(s));
  assert.equal(r.code, 2, r.out); assert.match(r.out, why); assert.deepEqual(snapshot(root), a);
  assert.equal((await go(root, server(s), ['--accept', 'deadbeef'])).code, 1);
  const ok = await go(root, server(s), ['--accept', await codes(root, server(s))]);
  assert.equal(ok.code, 0, ok.out); assert.equal((await go(root, server(s), ['--check'])).code, 0);
});
test('정상적인 변화는 멈추지 않는다: 순위 교체, 하위권 제외, 레거시 일부 변화, 컵 금지, 시작만 Z인 이벤트', async t => {
  const { root, s } = await ready(t);
  for (const l of ['gl', 'mega']) { const x = s.ranks[l]; [x[0], x[1]] = [{ ...x[1], score: x[0].score }, { ...x[0], score: x[1].score }]; drop(s, l, s.ranks.gl.at(-1).speciesId === undefined ? '' : 'slaking_shadow'); }
  const p = s.gm.pokemon.find(q => q.eliteMoves.length); const lost = p.eliteMoves.pop();
  const top = s.ranks.holiday[0].speciesId; drop(s, 'holiday', top);
  s.gm.cups = [{ name: 'holiday', exclude: [{ filterType: 'id', values: [top], leagues: [1500] }] }];
  s.events.push(ev('t-duo', 'Duo Research', 'timed-research', '2026-12-17T01:00:00.000Z', '2027-01-31T23:59:00.000'));
  let r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.match(r.out, /레거시 기술: \d+개 → \d+개, 추가 0, 삭제 1/); assert.ok(lost);
  assert.deepEqual([find(root, 't-duo').start, find(root, 't-duo').end], ['2026-12-17 10:00', '2027-01-31 23:59']);
  event(s, 't-duo').end = '2027-02-01T23:59:00.000';
  r = await go(root, server(s)); assert.equal(r.code, 0, r.out); assert.equal(find(root, 't-duo').endDate, '2027-02-01');
});
test('주소는 같은데 번호와 이름이 바뀌면 보류하고, 확인하면 새 행사로 바꾼다', async t => {
  const { root, s } = await ready(t), was = find(root, 't-local');
  Object.assign(event(s, 't-local'), { eventID: 'other', name: 'Pikachu Spotlight Hour', extraData: { spotlight: { bonus: '3× Catch XP' } } });
  let r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.deepEqual(find(root, 't-local'), was); assert.match(r.out, /보류했습니다/);
  r = await go(root, server(s), ['--accept', /새 내용이 맞으면 확인번호 (\w{8})/.exec(r.out)[1]]);
  assert.equal(r.code, 0, r.out); assert.deepEqual([find(root, 't-local').name, find(root, 't-local').notes], ['피카츄 스포트라이트 아워', ['포획 XP 3배']]);
});
test('행사 종류에 맞지 않는 혜택은 받지 않고, 주소 끝의 / 차이로 중복 등록하지 않는다', async t => {
  const { root, s } = await ready(t);
  s.events.push(ev('t-hour', 'Pikachu Raid Hour', 'raid-hour', '2027-01-08T18:00:00.000', '2027-01-08T19:00:00.000', { spotlight: { bonus: '2× Catch Candy' } }));
  event(s, 't-cd').link = 'https://leekduck.com/events/t-cd';
  const n = load(root).POGO_EVENTS.length, r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.deepEqual(find(root, 't-hour').notes, []); assert.equal(load(root).POGO_EVENTS.length, n + 1);
  assert.equal(linkKey('https://LeekDuck.com/events/a/?x=1'), linkKey('https://leekduck.com/events/a'));
});
test('이름과 혜택은 한 묶음이다: 사람이 고친 이름에 새 혜택을 붙이지 않는다', async t => {
  const { root, s } = await ready(t);
  edit(root, d => { d.POGO_EVENTS.find(x => x.link.includes('t-local')).name = '플러시 · 마이농 스포트라이트 아워'; });
  assert.equal((await approve(root, server(s))).code, 0);
  const was = find(root, 't-local');
  Object.assign(event(s, 't-local'), { name: 'Pikachu Spotlight Hour', extraData: { spotlight: { bonus: '3x Catch XP' } }, end: '2027-01-07T20:00:00.000' });
  s.events.find(e => e.eventID === 't-long').end = '2027-01-26T20:00:00.000'; // 다른 행사는 계속 갱신한다
  let r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); assert.deepEqual(find(root, 't-local'), was); assert.match(r.out, /그대로 두고 보류했습니다/); assert.equal(find(root, 't-long').endDate, '2027-01-26');
  const kept = snapshot(root), [keep, use] = keepUse(r.out);
  r = await go(root, server(s), ['--accept', use]); let e = find(root, 't-local');
  assert.equal(r.code, 0, r.out); assert.deepEqual([e.name, e.nameEn, e.notes, e.end], ['피카츄 스포트라이트 아워', 'Pikachu Spotlight Hour', ['포획 XP 3배'], '2027-01-07 20:00']);
  for (const f of FILES) fs.writeFileSync(path.join(root, f), Buffer.from(kept[f], 'base64'));
  r = await go(root, server(s), ['--accept', keep]); e = find(root, 't-local');
  assert.equal(r.code, 0, r.out); assert.deepEqual([e.name, e.notes, e.end], [was.name, was.notes, '2027-01-07 20:00']);
  assert.doesNotMatch((await go(root, server(s))).out, /보류했습니다/);
  for (const f of FILES) fs.writeFileSync(path.join(root, f), Buffer.from(kept[f], 'base64'));
  event(s, 't-local').name = 'Bulbasaur, Pikachu Spotlight Hour'; // 그사이 또 바뀌면 예전 번호는 쓰지 못한다
  assert.equal((await go(root, server(s), ['--accept', use])).code, 1); assert.equal((await go(root, server(s), ['--accept', keep])).code, 1);
});
test('옛 events.js가 섞이면 사람이 고친 것으로 받아들이지 않고, 확인한 것만 저장한다', async t => {
  const { root, s } = await ready(t), at = path.join(root, 'events.js'), old = fs.readFileSync(at);
  event(s, 't-local').extraData.spotlight.bonus = '2× Catch XP'; event(s, 't-long').end = '2027-01-26T20:00:00.000';
  assert.equal((await go(root, server(s))).code, 0);
  const now = fs.readFileSync(at); fs.writeFileSync(at, old);
  const a = snapshot(root); let r = await go(root, server(s));
  assert.equal(r.code, 2, r.out); assert.match(r.out, /포획 XP 2배 → 포획 사탕 2배/); assert.match(r.out, /종료 시각 2027-01-26 20:00 → 2027-01-25 20:00/); assert.deepEqual(snapshot(root), a);
  const [one] = (await codes(root, server(s))).split(',');
  r = await go(root, server(s), ['--accept', one]); assert.equal(r.code, 2, r.out); assert.deepEqual(snapshot(root), a); // 하나만 확인해서는 저장하지 않는다
  r = await go(root, server(s, { ScrapedDuck: new Unreachable('x') })); assert.equal(r.code, 2, r.out);
  fs.writeFileSync(at, now); assert.equal((await go(root, server(s))).code, 0);
  edit(root, d => { d.POGO_EVENTS_UPDATED = '2020-01-01'; }); // 내용은 같고 갱신일만 옛것이면 되돌린다
  r = await go(root, server(s)); assert.equal(r.code, 0, r.out); assert.deepEqual(fs.readFileSync(at), now);
});
test('추천의 화풀이는 그림자, 은혜갚기는 정화할 수 있는 포켓몬만', async t => {
  const { root, s } = await ready(t), a = snapshot(root), rec = (id, m) => { const x = sources(); for (const lg in x.ranks) for (const r of x.ranks[lg]) if (r.speciesId === id) r.moveset = [r.moveset[0], m, ...r.moveset.slice(2)]; return x; };
  const plain = s.ranks.gl.find(r => !r.speciesId.endsWith('_shadow') && r.moveset.length === 3).speciesId, shadow = s.ranks.gl.find(r => r.speciesId.endsWith('_shadow') && r.moveset.length === 3).speciesId;
  for (const [id, m] of [[plain, 'FRUSTRATION'], [shadow, 'RETURN']]) { const r = await go(root, server(rec(id, m))); assert.equal(r.code, 1, r.out); assert.match(r.out, /배우는 기술에 없습니다/); }
  for (const [id, m] of [[plain, 'RETURN'], [shadow, 'FRUSTRATION']]) {
    const x = rec(id, m); assert.equal((await go(root, server(x), ['--dry-run'])).code, 0);
    x.gm.pokemon.find(p => p.speciesId === id).tags = [];
    const r = await go(root, server(x)); assert.equal(r.code, 2, r.out); assert.match(r.out, /원본에 표시가 없습니다/);
  }
  assert.deepEqual(snapshot(root), a);
});
test('원본의 id와 이름이 어긋나거나 기존 기술의 이름이 바뀌면 사람이 확인한다', async t => {
  const { root, s } = await ready(t), a = snapshot(root), id = s.ranks.gl.find(r => !r.speciesId.includes('_')).speciesId;
  Object.assign(s.gm.pokemon.find(p => p.speciesId === id), { dex: 25, speciesName: 'Pikachu' });
  let r = await go(root, server(s)); assert.equal(r.code, 2, r.out); assert.match(r.out, /id와 영문 이름이 서로 맞지 않습니다/); assert.deepEqual(snapshot(root), a);
  r = await approve(root, server(s)); assert.equal(r.code, 0, r.out); assert.equal(load(root).POGO_GL.find(p => p.id === id).ko, '피카츄');
  const x = sources(), m = x.ranks.gl[0].moveset[1]; x.gm.moves.find(y => y.moveId === m).name = 'Giga Drain';
  const other = await ready(t); r = await go(other.root, server(x)); assert.equal(r.code, 2, r.out); assert.match(r.out, /원본의 이름이 바뀌었습니다 \(.+ → Giga Drain\)/);
  r = await approve(other.root, server(x)); assert.equal(r.code, 0, r.out); assert.equal(load(other.root).POGO_MOVES[m].n, '기가드레인');
});
test('확인번호는 확인한 그 내용에만 쓸 수 있다', async t => {
  const { root, s } = await ready(t), tail = (x, a, b) => { for (const l of ['gl', 'mega']) x.ranks[l].splice(a, b); return x; };
  const cases = [ // 개수는 같고 대상이나 내용만 다른 두 변경
    [x => tail(x, 700, 200), x => tail(x, 800, 200)],
    ...[0, 1].map(k => [0, 1].map(j => x => { const l = x.gm.pokemon.filter(p => p.eliteMoves.length), n = Math.floor(l.length / 2); for (const p of k ? l.slice(j, n + j) : j ? l.slice(-n) : l.slice(0, n)) p.eliteMoves = []; })),
    [0, 1].map(j => x => { const r = x.ranks.gl.filter(q => q.moveset.length === 3)[3]; r.moveset.splice(1 + j, 1); }),
    [0, 1].map(j => x => { x.ranks.gl.splice(500 + j, 1); }),
    ['2027-01-13T06:00:00.000Z', '2027-01-12T12:00:00.000Z'].map(v => x => { event(x, 't-battle').end = v; })
  ];
  for (const [i, [f, g]] of cases.entries()) {
    const x = sources(), y = sources(); f(x); g(y);
    const [a, b] = [await codes(root, server(x)), await codes(root, server(y))];
    assert.ok(a && b, `${i}`); assert.ok(!a.split(',').some(c => b.split(',').includes(c)), `${i}: ${a} / ${b}`); assert.equal(await codes(root, server(x)), a);
    assert.equal((await go(root, server(y), ['--dry-run', '--accept', a])).code, 1);
  }
  // 번호가 겹친 행사: 이름은 같아도 혜택이 다르면 다른 확인번호다
  const held = async bonus => { const x = sources(); Object.assign(event(x, 't-local'), { eventID: 'other', extraData: { spotlight: { bonus } } }); return /새 내용이 맞으면 확인번호 (\w{8})/.exec((await go(root, server(x), ['--dry-run'])).out)[1]; };
  assert.notEqual(await held('2× Catch XP'), await held('3× Catch XP'));
});
test('화면: 유지하는 컵의 추천에서 지금 배울 수 없는 기술을 뺀다', () => {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8'), cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
  const code = cut('const movesReady =', 'const movesFailText') + cut('  // 추천 노말어택으로', 'const typeLabel');
  const M = { F1: { e: 5, tr: 1 }, F2: { e: 9, tr: 1 }, C1: { p: 1, e: 50 }, C2: { p: 1, e: 50 }, RETURN: { p: 1, e: 70 }, FRUSTRATION: { p: 1, e: 70 } };
  const moves = (sh, rec, learn = [['F1'], ['C1'], []]) => {
    const w = { POGO_MOVES: Object.fromEntries(Object.entries(M).map(([k, v]) => [k, { ...v, id: k, t: 'fire' }])), POGO_LEARNSETS: { a: learn }, POGO_RECS: { holiday: { a: rec } } };
    const r = new Function('window', 'currentLeague', `${code}; return movesFor;`)(w, 'holiday')({ id: 'a', sh, types: ['fire'] });
    return [r.fms, r.cms].map(l => l.filter(m => m.rec).map(m => m.id).join());
  };
  assert.deepEqual(moves(false, ['F1', 'C1', 'C2']), ['F1', 'C1']);
  assert.deepEqual(moves(false, ['F2', 'C1']), ['', 'C1']); // 노말어택이 빠져도 스페셜을 노말로 보지 않는다
  assert.deepEqual(moves(false, ['F1', 'RETURN', 'FRUSTRATION']), ['F1', 'RETURN']); assert.deepEqual(moves(true, ['F1', 'RETURN', 'FRUSTRATION']), ['F1', 'FRUSTRATION']);
});
test('컵이 끝나 옛 추천만 남아도 갱신과 --check의 판정이 같고, 갱신일은 예전 그대로다', async t => {
  const { root, s } = await ready(t), was = load(root);
  s.gm.formats = [{ cup: 'all' }]; s.ranks.gl[0].score += 0.1;
  const id = s.ranks.holiday.map(r => r.speciesId).find(x => s.gm.pokemon.find(p => p.speciesId === x).chargedMoves.length > 3), g = s.gm.pokemon.find(p => p.speciesId === id), old = s.ranks.holiday.find(r => r.speciesId === id).moveset[1];
  g.chargedMoves = g.chargedMoves.filter(m => m !== old); g.eliteMoves = g.eliteMoves.filter(m => m !== old);
  for (const l of ['gl', 'mega', 'ml', 'ml_mega']) for (const x of s.ranks[l]) if (x.speciesId === id) x.moveset = [x.moveset[0], ...g.chargedMoves.slice(0, 2)];
  const r = await go(root, server(s));
  assert.equal(r.code, 0, r.out); const d = load(root);
  assert.deepEqual(d.POGO_RECS.holiday, was.POGO_RECS.holiday); assert.deepEqual(d.POGO_LEAGUE_UPDATED, { holiday: was.POGO_UPDATED });
  const c = await go(root, server(s), ['--check']); assert.equal(c.code, 0, c.out);
});
test('--check: 옛 moves.js, 바꿔치기한 한글 이름, 깨진 상태 파일을 잡는다', async t => {
  const { root, s } = await ready(t), put = (f, x) => fs.writeFileSync(path.join(root, f), x), get = f => fs.readFileSync(path.join(root, f), 'utf8');
  const old = get('moves.js'), data = get('data.js'), state = get('tools/data-state.json');
  s.ranks.gl[0].moveset.splice(1, 2, ...s.ranks.gl[0].moveset.slice(1, 3).reverse());
  assert.equal((await go(root, server(s))).code, 0);
  const now = get('moves.js'); assert.notEqual(now, old); put('moves.js', old);
  assert.match((await go(root, server(s), ['--check'])).out, /moves\.js: 마지막 갱신에서 만든 파일과 다릅니다/);
  assert.equal((await go(root, server(s, { pvpoke: new Unreachable('x') }))).code, 1);
  assert.equal((await go(root, server(s))).code, 0); assert.equal(get('moves.js'), now); // 원본이 있으면 바로잡는다
  put('data.js', data.replace(app0.POGO_GL[0].ko, '피카츄'));
  const r = await go(root, server(s)); assert.equal(r.code, 1); assert.match(r.out, /공식 이름/);
  put('data.js', data); put('tools/data-state.json', state.slice(0, 100)); assert.equal((await go(root, server(s), ['--check'])).code, 1);
  put('tools/data-state.json', '{"version":2}'); assert.equal((await go(root, server(s), ['--check'])).code, 1);
});
test('새 이름이 없으면 PokeAPI에 연결하지 못해도 갱신하고, 필요한 쪽만 건너뛴다', async t => {
  const { root, s } = await ready(t), broken = { PokeAPI: new Unreachable('x') };
  s.ranks.gl[0].score += 0.1;
  let r = await go(root, server(s, broken)); assert.equal(r.code, 0, r.out); assert.equal(load(root).POGO_UPDATED, '2027-01-01');
  s.ranks.gl[0].score += 0.1; s.events.push(ev('t-new', 'Newmon Raid Hour', 'raid-hour', '2027-01-08T18:00:00.000', '2027-01-08T19:00:00.000'));
  r = await go(root, server(s, broken), [], { now: NOW + DAY }); assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\[주의\][^]*PokeAPI/); assert.equal(find(root, 't-new'), undefined); assert.equal(load(root).POGO_UPDATED, '2027-01-02');
});
test('지난달에 끝난 이벤트는 남기고 그 전 달 것은 뺀다. 오래 쉰 뒤에도 멈추지 않는다', async t => {
  const { root, s } = await ready(t);
  const row = (id, end) => ({ ...load(root).POGO_EVENTS[0], name: `지난 ${id}`, link: `https://leekduck.com/events/${id}/`, start: `${end} 10:00`, end: `${end} 20:00`, startDate: end, endDate: end, notes: [], notesEn: [] });
  edit(root, d => d.POGO_EVENTS.push(row('p1', '2026-12-01'), row('p2', '2026-11-30')));
  assert.equal((await approve(root, server(s), { now: Date.parse('2026-12-31T14:00:00Z') })).code, 0);
  event(s, 't-long').end = '2027-01-28T20:00:00.000';
  const r = await go(root, server(s), [], { now: Date.parse('2027-01-31T14:00:00Z') });
  assert.equal(r.code, 0, r.out); assert.ok(find(root, 'p1')); assert.equal(find(root, 'p2'), undefined);
  s.events = [ev('t-late', 'April Community Day', 'community-day', '2027-04-10T14:00:00.000', '2027-04-10T17:00:00.000')];
  const late = await go(root, server(s), [], { now: Date.parse('2027-04-01T00:00:00Z') });
  assert.notEqual(late.code, 1, late.out);
});

// ---- 검사가 잘못된 앱 파일을 실제로 잡는지 ----
const BAD = {
  '빈 한글 이름': [d => { d.POGO_GL[0].ko = ' '; }, /한글 이름/],
  '순위 번호 빠짐': [d => { d.POGO_GL[10].rank = 12; }, /순위 번호/],
  '정보 없는 포켓몬': [d => { d.POGO_MEGA_RANKS[3][0] = 'ghost_mon'; }, /포켓몬 정보가 없습니다/],
  '사전에 없는 추천 기술': [d => { d.POGO_RECS.gl[d.POGO_GL[0].id][1] = 'NOPE'; }, /기술/],
  '날짜 순서': [d => { d.POGO_EVENTS[0].end = '2020-01-01 00:00'; d.POGO_EVENTS[0].endDate = '2020-01-01'; }, /종료가 시작보다/],
  '없는 날짜': [d => { d.POGO_EVENTS[0].start = '2026-02-30 10:00'; d.POGO_EVENTS[0].startDate = '2026-02-30'; }, /시각 형식/],
  '원문 링크 없는 요약': [d => { d.POGO_EVENTS.find(e => e.notes.length).link = ''; }, /원문 링크/],
  '버프에 태그': [d => { Object.values(d.POGO_MOVES).find(m => m.buf).buf = '<img src=x>'; }, /효과가 틀립니다/],
  '중복 추천': [d => { const r = d.POGO_RECS.gl[d.POGO_GL[0].id]; r[2] = r[1]; }, /중복됩니다/],
  '한쪽만 있는 요약': [d => { d.POGO_EVENTS.find(e => e.notes.length).notesEn = []; }, /요약의 개수/],
  '시트 밖 그림': [d => { d.POGO_SPRITE_MAP['1'] = 99999; }, /시트 밖/]
};
for (const [name, [f, why]] of Object.entries(BAD)) test(`검사: ${name}`, () => {
  const d = clone(app0); f(d);
  let files;
  try { files = { 'data.js': renderData(d), 'leagues.js': renderLeagues(d), 'moves.js': renderMoves(d), 'events.js': renderEvents(d), 'sprite-sheets.js': renderSprites(d) }; }
  catch (e) { return assert.match(e.message, /기술/); }
  const bad = check({ read: x => files[x] !== undefined ? Buffer.from(files[x]) : fs.readFileSync(path.join(REPO, x)) });
  assert.ok(bad.some(b => why.test(b)), bad.join('\n') || '문제를 찾지 못함');
});
test('검사: 깨진 JS, 파일 크기, 잘린 그림', () => {
  const read = over => f => over[f] ?? fs.readFileSync(path.join(REPO, f));
  assert.match(check({ read: read({ 'moves.js': Buffer.from('window.POGO_MOVES = {') }) })[0], /JS로 불러오지 못했습니다/);
  const moves = fs.readFileSync(path.join(REPO, 'moves.js'), 'utf8').replace(/(ROWS = `\w+:)../, '$1zz'); // 사전에 없는 번호
  assert.ok(check({ read: read({ 'moves.js': Buffer.from(moves) }) }).some(b => /기술 사전에 없습니다/.test(b)));
  assert.ok(check({ read: read({}), beforeRead: () => Buffer.alloc(10) }).some(b => /크기가/.test(b)));
  const w = fs.readFileSync(path.join(REPO, 'sprites-1.webp'));
  assert.deepEqual(webpSize(w), [640, 768]); assert.equal(webpSize(w.subarray(0, 5000)), null);
  assert.ok(check({ read: read({ 'sprites-1.webp': w.subarray(0, 5000) }) }).some(b => /그림 파일이 없거나/.test(b)));
});
test('이름: 모르는 말이 섞이면 전체를 영어로 둔다', () => {
  const rows = t => { const [h, ...r] = t.trim().split('\n').map(l => l.split(',')); return r.map(x => Object.fromEntries(h.map((k, i) => [k, x[i]]))); };
  const n = makeNames(Object.fromEntries(Object.entries(CSVS).map(([k, v]) => [k, rows(v)])), app0.POGO_GL);
  const name = (x, type = 'event') => eventName({ name: x, type }, n).name;
  assert.equal(name('Bulbasaur, Ivysaur, and Pikachu Raid Hour'), '이상해씨·이상해풀·피카츄 레이드 아워');
  assert.equal(name('Bulbasaur and Nobody Raid Hour'), 'Bulbasaur and Nobody Raid Hour');
  assert.equal(name('Mega Venusaur in Mega Raids'), '메가 이상해꽃 메가 레이드'); assert.equal(name('Shadow Pikachu in Shadow Raids'), '그림자 피카츄 레이드');
  assert.equal(name('Great League and Mystery Cup: Great League Edition | S', 'go-battle-league'), 'Great League and Mystery Cup: Great League Edition');
  assert.equal(bonus('Free cookies'), null); assert.equal(bonus('3x Catch XP'), '포획 XP 3배');
});
