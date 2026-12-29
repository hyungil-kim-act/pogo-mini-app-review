// 앱 데이터 파일을 읽고 쓰는 형식. 같은 데이터를 넣으면 지금 파일과 한 글자도 다르지 않게 만든다.
import vm from 'node:vm';

export const DATA_FILES = ['data.js', 'leagues.js', 'moves.js', 'events.js', 'sprite-sheets.js'];

// 앱과 같은 방식으로 JS를 차례로 실행해 window.POGO_* 값을 얻는다
export function loadApp(read, files = ['cpm.js', ...DATA_FILES]) {
  const w = {};
  w.window = w;
  vm.createContext(w);
  for (const f of files) vm.runInContext(read(f), w, { filename: f, timeout: 10000 });
  return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(w).filter(([k]) => k.startsWith('POGO_')))));
}

const line = (k, v) => `window.${k} = ${JSON.stringify(v)};\n`;
export const renderData = d => line('POGO_UPDATED', d.POGO_UPDATED) + line('POGO_GL', d.POGO_GL) + line('POGO_MEGA_ONLY', d.POGO_MEGA_ONLY) + line('POGO_MEGA_RANKS', d.POGO_MEGA_RANKS);
// POGO_LEAGUE_UPDATED는 원본에서 사라져 예전 데이터를 유지하는 리그가 있을 때만 쓴다
export const renderLeagues = d => line('POGO_EXTRA_POOL', d.POGO_EXTRA_POOL) + line('POGO_LEAGUE_RANKS', d.POGO_LEAGUE_RANKS)
  + (Object.keys(d.POGO_LEAGUE_UPDATED || {}).length ? line('POGO_LEAGUE_UPDATED', d.POGO_LEAGUE_UPDATED) : '');
export const renderEvents = d => line('POGO_EVENTS_UPDATED', d.POGO_EVENTS_UPDATED) + line('POGO_EVENTS', d.POGO_EVENTS);
export const renderSprites = d => '// 값은 칸 번호(왼쪽 위부터). start 이상인 번호는 그 시트의 (번호 - start)번째 칸이다. 첫 장은 각 리그 상위 포켓몬이다.\n'
  + line('POGO_SPRITE_SHEETS', d.POGO_SPRITE_SHEETS) + line('POGO_SPRITE_MAP', d.POGO_SPRITE_MAP) + line('POGO_FORM_SPRITE_MAP', d.POGO_FORM_SPRITE_MAP);

const A = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
// id는 아래 템플릿 문자열에 그대로 들어가므로 쓸 수 있는 글자를 제한한다 (나머지는 모두 JSON.stringify로 쓴다)
export const MON_ID = /^[a-z0-9_]+$/, MOVE_ID = /^[A-Z0-9_]+$/;
export function renderMoves({ POGO_MOVES: M, POGO_LEARNSETS: L, POGO_RECS: R }) {
  for (const id of Object.keys(L)) if (!MON_ID.test(id)) throw new Error(`포켓몬 id에 쓸 수 없는 글자: ${JSON.stringify(id)}`);
  const ix = new Map(Object.keys(M).map((m, i) => [m, i])), lgs = Object.keys(R);
  const code = m => {
    if (!ix.has(m) || ix.get(m) >= 36 * 36) throw new Error(`기술 번호를 적을 수 없음: ${m}`);
    return ix.get(m).toString(36).padStart(2, '0');
  };
  const rows = Object.entries(L).map(([id, sets]) => {
    const all = sets.flat();
    if (all.length > A.length) throw new Error(`기술이 너무 많음: ${id}`);
    const rec = lgs.map(lg => (R[lg][id] || []).map(m => all.includes(m) ? A[all.indexOf(m)] : '!' + code(m)).join(''));
    return `${id}:${sets.map(s => s.map(code).join('')).join('|')}:${rec.join(',')}`;
  });
  return `window.POGO_MOVES = ${JSON.stringify(M)};
// 포켓몬별 한 줄: id:노말어택|스페셜어택|레거시 기술:리그별 PvPoke 추천(${lgs.join(',')})
// 기술은 POGO_MOVES에서의 순서를 36진수 두 자리로 적는다. 추천은 같은 줄의 몇 번째 기술인지 한 글자(0-9a-zA-Z)로 적고,
// 그 줄에 없는 기술이면 ! 뒤에 두 자리 번호를 적는다. 아래에서 POGO_LEARNSETS와 POGO_RECS로 펼친다.
// POGO_MOVES에 기술을 추가할 때는 번호가 밀리지 않게 맨 뒤에 넣는다.
(() => {
  const ROWS = \`${rows.join('\n')}\`;
  const LEAGUES = ${JSON.stringify(lgs)};
  const AT = '${A}';
  const ids = Object.keys(window.POGO_MOVES);
  const decode = s => (s.match(/../g) || []).map(c => ids[parseInt(c, 36)]);
  const sets = {}, recs = {};
  for (const lg of LEAGUES) recs[lg] = {};
  for (const row of ROWS.split('\\n')) {
    const [id, moves, rec] = row.split(':');
    const set = sets[id] = moves.split('|').map(decode);
    const all = set.flat();
    rec.split(',').forEach((s, i) => {
      if (s) recs[LEAGUES[i]][id] = s.match(/!..|./g).map(c => c[0] === '!' ? decode(c.slice(1))[0] : all[AT.indexOf(c)]);
    });
  }
  window.POGO_LEARNSETS = sets;
  window.POGO_RECS = recs;
})();
`;
}
