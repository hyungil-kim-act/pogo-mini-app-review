// 한글 이름. PokeAPI 공식 이름과 여기 적힌 정해진 문구만 쓴다. 모르는 말이 하나라도 있으면 null을 돌려준다 (지어내지 않는다).
const KO = '3', EN = '9';
const norm = s => s.toLowerCase().replace(/[’‘`]/g, "'").trim();
const REGIONS = { Alolan: '알로라', Galarian: '가라르', Hisuian: '히스이', Paldean: '팔데아' };

export class NeedApi extends Error {} // 앱에 없는 새 이름이라 PokeAPI가 필요하다
const plainEn = s => s.normalize('NFD').toLowerCase().replace(/♀/g, 'female').replace(/♂/g, 'male').replace(/[^a-z0-9]/g, '');

// api가 null이면 앱에 이미 있는 이름만 안다. 그 밖의 이름을 물으면 NeedApi를 던진다
export function makeNames(api, pool) {
  if (!api) {
    const need = () => { throw new NeedApi(); };
    const known = new Map(pool.flatMap(p => [...p.sh ? [] : [[norm(p.en), p.ko]], ...p.pre.map(x => [norm(x.en), x.ko])]));
    return { preOf: need, pokemon: need, isDefaultForm: need, move: need, official: need, species: n => known.get(norm(speciesKey(n).key)) ? speciesKey(n).shadow + known.get(norm(speciesKey(n).key)) : need() };
  }
  const pick = (rows, id, lang) => new Map(rows.filter(r => r.local_language_id === lang && r.name).map(r => [r[id], r.name]));
  const ko = pick(api.pokemon_species_names, 'pokemon_species_id', KO), en = pick(api.pokemon_species_names, 'pokemon_species_id', EN);
  const parent = new Map(api.pokemon_species.map(r => [r.id, r.evolves_from_species_id]));
  const dexByEn = new Map([...en].map(([id, n]) => [norm(n), id]));
  const formKo = new Map(api.pokemon_form_names.filter(r => r.local_language_id === KO).map(r => [r.pokemon_form_id, r]));
  const forms = new Map(api.pokemon_forms.map(r => [r.identifier, r]));
  const poolKo = new Map(pool.filter(p => !p.sh).map(p => [norm(p.en), p.ko]));
  const moveEn = pick(api.move_names, 'move_id', EN), moveKo = pick(api.move_names, 'move_id', KO);
  const moveByEn = new Map([...moveEn].map(([id, n]) => [norm(n), moveKo.get(id)]));
  const typeName = pick(api.type_names, 'type_id', KO), typeKo = new Map(api.types.map(r => [r.identifier, typeName.get(r.id)]));

  const form = p => forms.get(p.speciesId.replace(/_shadow$/, '').replace(/_/g, '-'));
  return {
    // 도감번호의 공식 이름. PvPoke의 영어 이름이 이 도감번호의 포켓몬이 맞는지도 알려 준다
    official(dex, speciesName) {
      const o = en.get(String(dex)), base = speciesName.split(/ \(|_/)[0];
      return { ko: ko.get(String(dex)), en: o, match: !!o && [base, speciesName].some(x => plainEn(x) === plainEn(o)) };
    },
    // 앞 단계부터 순서대로
    preOf(dex) {
      const out = [];
      for (let id = parent.get(String(dex)); id; id = parent.get(id)) out.unshift({ dex: +id, ko: ko.get(id), en: en.get(id) });
      return out;
    },
    // PvPoke 포켓몬의 한글 이름. sure가 false면 폼 이름을 영어로 남긴 것이다
    pokemon(p) {
      const base = ko.get(String(p.dex));
      if (!base) return { ko: p.speciesName, sure: false };
      const [, ...tags] = p.speciesName.split(/ \(|\)/).map(s => s.trim()).filter(Boolean);
      const shadow = tags.includes('Shadow') ? '그림자 ' : '', tag = tags.find(t => t !== 'Shadow');
      if (!tag) return { ko: shadow + base, sure: true };
      const mega = /^Mega(?: ([XYZ]))?$/.exec(tag);
      if (mega) return { ko: `${shadow}메가${mega[1] || ''} ${base}`, sure: true };
      if (tag === 'Primal') return { ko: `${shadow}원시 ${base}`, sure: true };
      if (REGIONS[tag]) return { ko: `${shadow}${REGIONS[tag]} ${base}`, sure: true };
      const f = formKo.get(form(p)?.id);
      if (f?.pokemon_name) return { ko: shadow + f.pokemon_name, sure: true };
      if (f?.form_name?.includes(base)) return { ko: shadow + f.form_name, sure: true }; // 커트로토무
      return { ko: `${shadow}${base} (${f?.form_name || tag})`, sure: !!f?.form_name };
    },
    // 기본 모습이면 도감번호의 그림을 그대로 써도 된다
    isDefaultForm: p => !/\((?!Shadow)/.test(p.speciesName) || form(p)?.is_default === '1',
    move(m) {
      const plus = m.name.endsWith('+') ? '+' : '', name = m.name.replace(/\+$/, ''), hit = moveByEn.get(norm(name));
      if (hit) return hit + plus;
      const v = /^(.+) \((\w+)\)$/.exec(name), base = v && moveByEn.get(norm(v[1])), type = typeKo.get(m.type);
      // "웨더볼(불꽃)"처럼 괄호가 타입일 때만. 테크노버스터는 카세트 이름이라 타입으로 바꿔 적는다
      return base && type && (v[2].toLowerCase() === m.type || v[1] === 'Techno Blast') ? `${base}(${type})${plus}` : null;
    },
    // 이벤트 이름에 나오는 영어 포켓몬 이름
    species(name) {
      const { shadow, n, key } = speciesKey(name);
      let m;
      const plain = x => ko.get(dexByEn.get(norm(x)));
      const hit = poolKo.get(norm(key)) || plain(n);
      if (hit) return shadow + hit;
      if ((m = /^(.+) \((Mega(?: [XYZ])?|Primal|Alolan|Galarian|Hisuian|Paldean)\)$/.exec(key)) && plain(m[1]))
        return shadow + (REGIONS[m[2]] || (m[2] === 'Primal' ? '원시' : m[2].replace('Mega', '메가').replace(' ', ''))) + ' ' + plain(m[1]);
      return null;
    }
  };
}

// "Mega Latios" → PvPoke 표기 "Latios (Mega)"
function speciesKey(name) {
  let n = name.trim();
  const shadow = /^Shadow /.test(n) ? '그림자 ' : '';
  n = n.replace(/^Shadow /, '').replace(/ Formes?\)$/, ')');
  let m, key = n;
  if ((m = /^Mega (.+?)(?: ([XYZ]))?$/.exec(n))) key = `${m[1]} (Mega${m[2] ? ' ' + m[2] : ''})`;
  else if ((m = /^Primal (.+)$/.exec(n))) key = `${m[1]} (Primal)`;
  else if ((m = /^(\w+) (.+)$/.exec(n)) && REGIONS[m[1]]) key = `${m[2]} (${m[1]})`;
  return { shadow, n, key };
}

// ---- 이벤트 문구 ----
const TYPES = { // eventType: [한글, 영어]
  event: ['이벤트', 'Event'], research: ['리서치', 'Event'], 'timed-research': ['시간제한 리서치', 'Timed Research'],
  'choose-your-path': ['시간제한 리서치', 'Event'], 'go-pass': ['GO 패스', 'GO Pass'], season: ['시즌', 'Season'],
  'raid-hour': ['레이드 아워', 'Raid Hour'], 'raid-day': ['레이드 데이', 'Raid Day'], 'max-mondays': ['맥스 먼데이', 'Max Monday'],
  'max-battles': ['맥스 배틀 데이', 'Max Battle Day'], 'go-battle-league': ['GO 배틀리그', 'GO Battle League'],
  'pokemon-spotlight-hour': ['스포트라이트 아워', 'Spotlight Hour'], 'community-day': ['커뮤니티 데이', 'Community Day'],
  'pokemon-go-tour': ['GO 투어', 'Event']
};
// 아는 종류가 아니면 원문 종류를 영어 그대로 쓴다
export function eventType(s) {
  if (s.type === 'raid-battles') {
    const ko = /in Shadow Raids/.test(s.name) ? '그림자 레이드' : /in Mega Raids/.test(s.name) ? '메가 레이드' : /in 5-star/.test(s.name) ? '5성 레이드' : '레이드';
    return { type: s.type, typeKo: ko, typeEn: 'Raid Battles' };
  }
  const t = TYPES[s.type];
  return { type: s.type, typeKo: t ? t[0] : s.heading, typeEn: t ? t[1] : s.heading };
}
export const knownType = t => t === 'raid-battles' || t in TYPES;

const SEASONS = { 'Daydream Destinations': '꿈꾸는 목적지' };
const LEAGUES = { 'Great League': '슈퍼리그', 'Ultra League': '하이퍼리그', 'Master League': '마스터리그',
  'Great League: Mega Edition': '슈퍼 메가', 'Ultra League: Mega Edition': '하이퍼 메가', 'Master League: Mega Edition': '마스터 메가' };
const CUPS = { 'Holiday Cup': '홀리데이컵', 'Fighting Cup': '파이팅컵', 'Jungle Cup': '정글컵', 'Love Cup': '러브컵',
  'Catch Cup': '캐치컵', 'Mega Catch Cup': '메가 캐치컵', '2027 GO EUIC Cup': '2027 GO EUIC컵' };
const EDITIONS = { 'Great League Edition': '슈퍼', 'Ultra League Edition': '하이퍼', 'Master League Edition': '마스터' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const month = m => MONTHS.indexOf(m) + 1;
const split = s => s.split(/, and | and |, /);
const all = (list, f) => { const r = list.map(f); return r.every(Boolean) ? r.join('·') : null; };

function battle(x) {
  if (LEAGUES[x]) return LEAGUES[x];
  const [cup, ed] = x.split(': ');
  return CUPS[cup] && (ed === undefined || EDITIONS[ed]) ? CUPS[cup] + (ed ? ` (${EDITIONS[ed]})` : '') : null;
}
export function eventName(s, names) {
  const mons = t => all(split(t), names.species);
  const wrap = (v, f) => v && f(v);
  const RULES = [
    [/^(.+) Spotlight Hour$/, m => wrap(mons(m[1]), v => `${v} 스포트라이트 아워`)],
    [/^(.+) Raid Hour$/, m => wrap(mons(m[1]), v => `${v} 레이드 아워`)],
    [/^(.+) in 5-star Raid Battles$/, m => wrap(mons(m[1]), v => `${v} 5성 레이드`)],
    [/^(.+) in Mega Raids$/, m => wrap(mons(m[1]), v => `${v} 메가 레이드`)],
    [/^(.+) in Shadow Raids$/, m => wrap(mons(m[1]), v => `${v} 레이드`)],
    [/^Dynamax (.+) during Max Monday$/, m => wrap(mons(m[1]), v => `맥스 먼데이: 다이맥스 ${v}`)],
    [/^(\[Makeup\] )?Gigantamax (.+) Max Battle Day$/, m => wrap(mons(m[2]), v => `${m[1] ? '[보상] ' : ''}거다이맥스 ${v} 배틀 데이`)],
    [/^(\w+) Community Day$/, m => month(m[1]) && `${month(m[1])}월 커뮤니티 데이`],
    [/^(.+) Community Day Classic$/, m => wrap(mons(m[1]), v => `${v} 커뮤니티 데이 복각`)],
    [/^(.+) Community Day$/, m => wrap(mons(m[1]), v => `${v} 커뮤니티 데이`)],
    [/^Super Mega Raid Day$/, () => '슈퍼 메가 레이드 데이'], [/^Raid Day$/, () => '레이드 데이'],
    [/^(.+) Super Mega Raid Day$/, m => wrap(mons(m[1]), v => `${v} 슈퍼 메가 레이드 데이`)],
    [/^(.+) Raid Day$/, m => wrap(mons(m[1]), v => `${v} 레이드 데이`)],
    [/^GO Pass: (\w+)$/, m => month(m[1]) && `GO 패스: ${month(m[1])}월`],
    [/^Choose Your Path: (.+) \((\w+) (\d+), \d{4}\)$/, m => SEASONS[m[1]] && month(m[2]) && `선택형 리서치: ${SEASONS[m[1]]} (${month(m[2])}/${m[3]})`]
  ];
  const en = s.type === 'go-battle-league' ? s.name.replace(/ \| [^|]+$/, '') : s.name; // 배틀리그는 뒤에 시즌 이름이 붙는다
  let ko = null;
  if (s.type === 'go-battle-league') { const v = split(en).map(battle); ko = v.every(Boolean) ? v.join(' · ') : null; }
  else for (const [re, f] of RULES) { const m = re.exec(en); if (m) { ko = f(m) || null; if (ko) break; } }
  return { name: ko || en, nameEn: en };
}

const WHAT = { 'Catch Candy': '포획 사탕', 'Catch XP': '포획 XP', 'Catch Stardust': '포획 별의모래', 'Transfer Candy': '박사 보내기 사탕',
  'Evolution XP': '진화 XP', 'Hatch Candy': '부화 사탕', 'Hatch XP': '부화 XP', 'Hatch Stardust': '부화 별의모래' };
export function bonus(text) { // 모르면 null
  let m;
  if (/^Increased Spawns$/i.test(text)) return '대량 발생';
  if ((m = /^(\d+)\s*[×x] (.+)$/i.exec(text)) && WHAT[m[2]]) return `${WHAT[m[2]]} ${m[1]}배`;
  if ((m = /^(\d+)-hour (Incense|Lures|Lure Modules)$/i.exec(text))) return `${/^inc/i.test(m[2]) ? '향로' : '루어모듈'} ${m[1]}시간 지속`;
  if ((m = /^(\d+)% less Stardust for trades$/i.exec(text))) return `교환 별의모래 ${m[1]}% 할인`;
  return null;
}
export const eventNotes = s => ({ notes: s.bonus.map(b => bonus(b) || b), notesEn: [...s.bonus] });
