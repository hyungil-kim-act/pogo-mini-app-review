// PvPoke 한 커밋으로 5개 리그의 순위, 점수, 능력치, 기술, 추천, 레거시를 만든다.
import { Stop, LEAGUE_KO } from './sources.mjs';
import { MON_ID, MOVE_ID } from './app-files.mjs';
import { codeOf } from './events.mjs';

const LEAGUES = Object.keys(LEAGUE_KO);
// 배우는 기술 목록에는 없지만 추천에 나올 수 있는 기술. 은혜갚기는 정화한 포켓몬, 화풀이는 그림자 포켓몬만 쓴다
export const extraRec = (id, m) => m === 'RETURN' ? !id.endsWith('_shadow') : m === 'FRUSTRATION' && id.endsWith('_shadow');
const EXTRA_TAG = { RETURN: 'shadoweligible', FRUSTRATION: 'shadow' };
// PvPoke의 이름을 id로 바꾸는 규칙. 어긋나는 것은 원본 1755종 중 8종뿐이다
const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f'’.:]/g, '').replace(/♀/g, ' female').replace(/♂/g, ' male').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const TEXT = /^[^<>&`\\]+$/;

const stage = n => Number.isInteger(n) && Math.abs(n) <= 4, pairOk = b => Array.isArray(b) && b.length === 2 && b.every(stage);
const strings = v => Array.isArray(v) && v.every(x => typeof x === 'string');
function buffOk(m) {
  if (m.buffs == null) return true;
  const chance = Number(m.buffApplyChance);
  return pairOk(m.buffs) && ['string', 'number'].includes(typeof m.buffApplyChance) && chance > 0 && chance <= 1
    && (m.buffTarget === 'both' ? pairOk(m.buffsSelf) && pairOk(m.buffsOpponent) : ['self', 'opponent'].includes(m.buffTarget));
}

// 쓰는 값의 형식을 모두 확인한다. 여기서 걸리면 원본 형식이 바뀐 것이다
function checkSource(src) {
  const bad = new Set();
  const { gm, ranks } = src;
  if (!Array.isArray(gm?.pokemon) || !Array.isArray(gm?.moves)) throw new Stop('PvPoke gamemaster의 형식이 바뀌었습니다.');
  const mons = new Map(gm.pokemon.map(p => [p?.speciesId, p])), moves = new Map(gm.moves.map(m => [m?.moveId, m]));
  if (mons.size !== gm.pokemon.length || moves.size !== gm.moves.length) bad.add('PvPoke 원본에 같은 id의 포켓몬이나 기술이 두 번 있습니다.');
  for (const m of gm.moves) {
    const w = `기술 ${JSON.stringify(m?.moveId)}`;
    if (typeof m?.moveId !== 'string' || !MOVE_ID.test(m.moveId) || typeof m.name !== 'string' || !TEXT.test(m.name)) { bad.add(`${w}: id나 이름에 쓸 수 없는 글자가 있습니다.`); continue; }
    if (![m.power, m.energy, m.energyGain].every(n => Number.isFinite(n) && n >= 0)) bad.add(`${w}: 위력이나 에너지가 숫자가 아닙니다.`);
    if (!buffOk(m)) bad.add(`${w}: 능력치 변화(버프) 형식이 바뀌었습니다.`);
  }
  for (const p of gm.pokemon) {
    const w = `포켓몬 ${JSON.stringify(p?.speciesId)}`;
    if (typeof p?.speciesId !== 'string' || !MON_ID.test(p.speciesId) || typeof p.speciesName !== 'string' || !TEXT.test(p.speciesName)) { bad.add(`${w}: id나 이름에 쓸 수 없는 글자가 있습니다.`); continue; }
    if (!strings(p.fastMoves) || !strings(p.chargedMoves) || !strings(p.types) || !p.baseStats || ['eliteMoves', 'legacyMoves', 'extraChargedMoves', 'tags'].some(k => p[k] != null && !strings(p[k])))
      bad.add(`${w}: 능력치, 타입, 기술 정보의 형식이 바뀌었습니다.`);
  }
  if (bad.size) throw new Stop(...bad);
  for (const [lg, list] of Object.entries(ranks)) {
    if (!Array.isArray(list) || !list.length) { bad.add(`${LEAGUE_KO[lg]}: 원본 순위가 비었거나 형식이 바뀌었습니다.`); continue; }
    for (const r of list) {
      const w = `${LEAGUE_KO[lg]} ${r?.speciesId}`, p = mons.get(r?.speciesId);
      if (!p) { bad.add(`${LEAGUE_KO[lg]}: 순위의 ${r?.speciesId}가 포켓몬 목록에 없습니다.`); continue; }
      if (typeof r.score !== 'number' || !strings(r.moveset) || !r.moves) { bad.add(`${w}: 점수나 추천 기술이 없습니다.`); continue; }
      const rec = r.moveset.filter(m => m !== 'none'), charged = [...p.chargedMoves, ...p.extraChargedMoves || []];
      for (const m of [...rec, ...p.fastMoves, ...charged]) if (!moves.has(m)) bad.add(`${w}: 기술 ${m}이 기술 목록에 없습니다.`);
      if (new Set(rec).size !== rec.length) bad.add(`${w}: 추천 기술이 중복됩니다 (${rec}).`);
      if (!p.fastMoves.includes(rec[0]) || !rec.slice(1).length || !rec.slice(1).every(m => charged.includes(m) || extraRec(p.speciesId, m))) bad.add(`${w}: 추천 기술이 배우는 기술에 없습니다 (${rec}).`);
    }
  }
  if (bad.size) throw new Stop(...bad);
  return { mons, moves };
}

const signed = n => (n > 0 ? '+' : '') + n;
const stats = ([a, d]) => [a && `공격 ${signed(a)}`, d && `방어 ${signed(d)}`].filter(Boolean).join(' ');
export function buffText(m) {
  if (!m.buffs) return '';
  if (m.buffTarget === 'both') return `자신 ${stats(m.buffsSelf)} · 상대 ${stats(m.buffsOpponent)}`;
  const pct = Math.floor(Number(m.buffApplyChance) * 100 + 1e-9);
  return `${m.buffTarget === 'self' ? '자신' : '상대'} ${stats(m.buffs)}${pct < 100 ? ` (${pct}%)` : ''}`;
}

// 결과: { data, frozen, review, ask } data는 POGO_* 값(날짜 제외)
export function buildPvp(app, src, names) {
  const { mons, moves } = checkSource(src);
  const frozen = src.missing, review = [], ask = [], need = (text, ...key) => ask.push({ code: codeOf(...key), text });
  const old = new Map([...app.POGO_MEGA_ONLY, ...app.POGO_GL, ...app.POGO_EXTRA_POOL].map(p => [p.id, p]));
  const oldRanks = { mega: app.POGO_MEGA_RANKS, ...app.POGO_LEAGUE_RANKS };
  const pairs = lg => frozen.includes(lg) ? oldRanks[lg] : src.ranks[lg].map(r => [r.speciesId, r.score]);

  const spriteMap = { ...app.POGO_FORM_SPRITE_MAP };
  const mon = (id, rank, score) => {
    const p = mons.get(id), was = old.get(id), o = p && was?.dex === p.dex ? was : undefined; // 다른 포켓몬이 됐으면 한글 이름도 새로 만든다
    if (!p) return { ...was, rank, score }; // 유지하는 리그에만 남은 포켓몬
    // 새 포켓몬이거나 이름·도감번호가 바뀌었으면 PokeAPI의 공식 이름과 맞는지 본다
    if (o?.en !== p.speciesName) {
      const off = names.official(p.dex, p.speciesName);
      if (!off.match) throw new Stop(`${id}: 이름(${p.speciesName})과 도감번호(${p.dex}, ${off.en || '없음'})가 서로 다른 포켓몬입니다.`);
      if (slug(p.speciesName) !== id) need(`${id}: 원본의 id와 영문 이름이 서로 맞지 않습니다 (${was ? `${was.en} → ` : ''}${p.speciesName}, 도감번호 ${p.dex}).`, 'name', id, was ? [was.en, was.dex] : null, p.speciesName, p.dex);
    }
    let ko = o?.ko;
    if (!o) {
      const n = names.pokemon(p);
      ko = n.ko;
      if (!n.sure) review.push(`${n.ko}: 새 포켓몬의 한글 이름 전체를 PokeAPI에서 찾지 못해 영어를 남겼습니다.`);
      const sid = id.replace(/_shadow$/, '');
      if (!(sid in spriteMap) && !old.has(sid) && !old.has(sid + '_shadow')) {
        const noDex = !(p.dex in app.POGO_SPRITE_MAP);
        if (!noDex && !names.isDefaultForm(p)) spriteMap[sid] = -1; // 다른 모습의 그림을 보여 주지 않고 자리 표시로 둔다
        if (noDex || spriteMap[sid] === -1) review.push(`${n.ko}: 그림이 없어 자리 표시로 나옵니다.`);
      }
    }
    // 기존 항목 위에 덮어써서 예전 이름 검색용 alt 같은 앱 전용 값을 지킨다
    return { ...o, id, rank, score, dex: p.dex, ko, en: p.speciesName, types: p.types.filter(t => t !== 'none'),
      atk: p.baseStats.atk, def: p.baseStats.def, hp: p.baseStats.hp, sh: id.endsWith('_shadow'), mg: (p.tags || []).includes('mega'),
      pre: o ? o.pre : names.preOf(p.dex) };
  };

  const gl = pairs('gl').map(([id, s], i) => mon(id, i + 1, s)), mega = pairs('mega');
  const have = new Set(gl.map(p => p.id));
  const megaOnly = mega.flatMap(([id, s], i) => have.has(id) ? [] : [mon(id, i + 1, s)]);
  megaOnly.forEach(p => have.add(p.id));
  const extra = [];
  for (const lg of ['ml', 'ml_mega', 'holiday']) for (const [id] of pairs(lg)) if (!have.has(id)) { have.add(id); extra.push(mon(id, 0, 0)); }

  // 배우는 기술은 PvPoke의 사용 횟수가 많은 순서로 보여 준다
  const uses = new Map();
  for (const lg of LEAGUES) for (const r of src.ranks[lg] || []) if (!uses.has(r.speciesId))
    uses.set(r.speciesId, new Map([...r.moves.fastMoves || [], ...r.moves.chargedMoves || [], ...r.moves.extraChargedMoves || []].map(m => [m.moveId, m.uses || 0])));
  const learnsets = {};
  for (const { id } of [...megaOnly, ...gl, ...extra]) {
    const p = mons.get(id), u = uses.get(id) || new Map();
    if (!p) { learnsets[id] = app.POGO_LEARNSETS[id]; continue; }
    const byUse = list => list.map((m, i) => [m, u.get(m) || 0, i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(x => x[0]);
    const fast = byUse(p.fastMoves), charged = byUse([...p.chargedMoves, ...p.extraChargedMoves || []].filter(m => moves.get(m).energy > 0)); // 에너지 없이 저절로 나가는 꿀꺽미사일은 뺀다
    const legacy = new Set([...p.eliteMoves || [], ...p.legacyMoves || []]);
    learnsets[id] = [fast, charged, [...fast, ...charged].filter(m => legacy.has(m))];
  }
  const recs = Object.fromEntries(LEAGUES.map(lg => [lg, frozen.includes(lg) ? app.POGO_RECS[lg]
    : Object.fromEntries(src.ranks[lg].map(r => [r.speciesId, r.moveset.filter(m => m !== 'none')]))]));

  // 이미 있던 기술은 지금 안 쓰여도 자리를 지키고 새 기술은 맨 뒤에 붙인다 (번호가 밀리면 moves.js 전체가 바뀐다)
  const used = new Set([...Object.values(learnsets).flat(2), ...Object.values(recs).flatMap(r => Object.values(r).flat())]);
  const dict = {};
  for (const id of [...Object.keys(app.POGO_MOVES), ...[...used].filter(m => !app.POGO_MOVES[m]).sort()]) {
    const m = moves.get(id), o = app.POGO_MOVES[id];
    if (!m) { dict[id] = o; continue; }
    const renamed = o && o.en !== m.name, ko = renamed ? names.move(m) || o.n : o?.n || names.move(m);
    if (renamed) need(`기술 ${id}: 원본의 이름이 바뀌었습니다 (${o.en} → ${m.name}). 한글 이름은 ${o.n} → ${ko}(으)로 나옵니다.`, 'move', id, o.en, o.n, m.name, ko);
    if (!ko) review.push(`${m.name}: 새 기술의 한글 이름을 찾지 못해 영어로 두었습니다.`);
    dict[id] = { n: ko || m.name, en: m.name, t: m.type, p: m.power, ...m.energyGain > 0 ? { e: m.energyGain, tr: m.turns } : { e: m.energy, buf: buffText(m) } };
  }
  // 정화하거나 그림자일 수 있는지 원본에 표시가 없으면 사람이 본다
  for (const lg of LEAGUES) for (const { speciesId: id, moveset } of src.ranks[lg] || []) for (const m of moveset)
    if (EXTRA_TAG[m] && !learnsets[id].flat().includes(m) && !(mons.get(id).tags || []).includes(EXTRA_TAG[m]))
      need(`${LEAGUE_KO[lg]} ${mons.get(id).speciesName}: 추천 기술 ${m}을 쓸 수 있는 포켓몬인지 원본에 표시가 없습니다.`, 'extra', lg, id, app.POGO_RECS[lg][id] || null, moveset);
  return { frozen, review, ask, data: {
    POGO_GL: gl, POGO_MEGA_ONLY: megaOnly, POGO_MEGA_RANKS: mega, POGO_EXTRA_POOL: extra,
    POGO_LEAGUE_RANKS: Object.fromEntries(['ml', 'ml_mega', 'holiday'].map(lg => [lg, pairs(lg)])),
    POGO_MOVES: dict, POGO_LEARNSETS: learnsets, POGO_RECS: recs, POGO_FORM_SPRITE_MAP: spriteMap
  } };
}

// 앞뒤 순위 변화를 짧게 요약한다
export function pvpSummary(a, b) {
  const out = [], name = new Map([...a.POGO_GL, ...a.POGO_MEGA_ONLY, ...a.POGO_EXTRA_POOL, ...b.POGO_GL, ...b.POGO_MEGA_ONLY, ...b.POGO_EXTRA_POOL].map(p => [p.id, p.ko]));
  const ids = (d, lg) => lg === 'gl' ? d.POGO_GL.map(p => [p.id, p.score]) : lg === 'mega' ? d.POGO_MEGA_RANKS : d.POGO_LEAGUE_RANKS[lg];
  for (const lg of LEAGUES) {
    const x = ids(a, lg), y = ids(b, lg), was = new Map(x.map(([id, s], i) => [id, [i + 1, s]]));
    const fresh = y.filter(([id]) => !was.has(id)), now = new Set(y.map(p => p[0])), gone = x.filter(([id]) => !now.has(id));
    const moved = y.filter(([id, s], i) => was.has(id) && (was.get(id)[0] !== i + 1 || was.get(id)[1] !== s)).length;
    const rec = Object.keys(b.POGO_RECS[lg]).filter(id => a.POGO_RECS[lg][id] && String(a.POGO_RECS[lg][id]) !== String(b.POGO_RECS[lg][id])).length;
    if (!fresh.length && !gone.length && !moved && !rec) continue;
    const some = l => l.slice(0, 5).map(([id]) => name.get(id)).join(', ') + (l.length > 5 ? ` 외 ${l.length - 5}` : '');
    out.push(`${LEAGUE_KO[lg]} ${y.length}종: 순위·점수 변화 ${moved}, 추천 기술 변화 ${rec}`
      + (fresh.length ? `, 추가 ${fresh.length} (${some(fresh)})` : '') + (gone.length ? `, 제외 ${gone.length} (${some(gone)})` : '')
      + ` · 1~3위 ${y.slice(0, 3).map(([id]) => name.get(id)).join(', ')}`);
  }
  const leg = d => new Set(Object.entries(d.POGO_LEARNSETS).flatMap(([id, s]) => s[2].map(m => `${id} ${m}`))), la = leg(a), lb = leg(b);
  const tell = l => { const s = l.slice(0, 5).map(x => { const [id, m] = x.split(' '); return `${name.get(id)} ${(b.POGO_MOVES[m] || a.POGO_MOVES[m]).n}`; }); return `${l.length}${l.length ? ` (${s.join(', ')}${l.length > 5 ? ` 외 ${l.length - 5}` : ''})` : ''}`; };
  const plus = [...lb].filter(x => !la.has(x)), minus = [...la].filter(x => !lb.has(x));
  if (plus.length || minus.length) out.push(`레거시 기술: ${la.size}개 → ${lb.size}개, 추가 ${tell(plus)}, 삭제 ${tell(minus)}`);
  const mv = Object.keys(b.POGO_MOVES).filter(m => a.POGO_MOVES[m] && JSON.stringify(a.POGO_MOVES[m]) !== JSON.stringify(b.POGO_MOVES[m])).length;
  const add = Object.keys(b.POGO_MOVES).filter(m => !a.POGO_MOVES[m]).map(m => b.POGO_MOVES[m].n);
  if (mv || add.length) out.push(`기술: 수치 변화 ${mv}${add.length ? `, 추가 ${add.length} (${add.slice(0, 8).join(', ')})` : ''}`);
  return out;
}
