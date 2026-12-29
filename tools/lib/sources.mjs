// 공개 원본을 받는다. 비밀키, 쿠키, 사용자 정보는 보내지 않는다.
export class Stop extends Error {         // 사람이 봐야 하는 문제. 아무 파일도 바꾸지 않고 끝낸다
  constructor(...problems) { super(problems.join('\n')); this.problems = problems; }
}
export class Unreachable extends Error {} // 원본에 연결하지 못함 (내용이 이상한 것과 구분한다)

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 글자를 돌려준다. 파일이 없으면(404) null
export async function fetchText(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(2000 * i);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (r.status === 404) return null;
      if (r.ok) return await r.text();
      last = `HTTP ${r.status}`;
    } catch (e) { last = e.cause?.code || e.name; }
  }
  throw new Unreachable(`${url} (${last})`);
}

export const LEAGUE_FILES = {
  gl: 'all/overall/rankings-1500', mega: 'mega/overall/rankings-1500',
  ml: 'all/overall/rankings-10000', ml_mega: 'mega/overall/rankings-10000',
  holiday: 'holiday/overall/rankings-1500'
};
export const LEAGUE_KO = { gl: '슈퍼리그', mega: '슈퍼 메가', ml: '마스터리그', ml_mega: '마스터 메가', holiday: '홀리데이 컵' };
const SEASONAL = ['holiday']; // 기간이 끝나면 원본에서 사라질 수 있는 컵

// 브랜치의 현재 커밋. 파일을 모두 이 커밋에서 받아 중간에 원본이 바뀌어도 섞이지 않게 한다
async function headOf(get, repo, branch) {
  const t = await get(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`);
  const m = new RegExp(`([0-9a-f]{40}) refs/heads/${branch}\\n`).exec(t || '');
  if (!m) throw new Stop(`${repo}의 ${branch} 브랜치를 찾지 못했습니다. 원본 주소가 바뀌었는지 확인하세요.`);
  return m[1];
}
async function getFile(get, repo, sha, path, optional) {
  const t = await get(`https://raw.githubusercontent.com/${repo}/${sha}/${path}`);
  if (t === null && !optional) throw new Stop(`원본 파일이 없습니다: ${repo} ${path}`);
  return t;
}
function parseJson(text, what) {
  try { return JSON.parse(text); } catch { throw new Stop(`${what}: 깨진 JSON입니다.`); }
}

// missing: 원본에서 사라졌거나 진행이 끝난 컵. 기존 데이터를 유지한다
export async function getPvp(get, sha) {
  const repo = 'pvpoke/pvpoke';
  sha ||= await headOf(get, repo, 'master');
  const gm = parseJson(await getFile(get, repo, sha, 'src/data/gamemaster.json'), 'PvPoke gamemaster');
  if (!Array.isArray(gm?.formats) || !gm.formats.length) throw new Stop('PvPoke 진행 컵 목록의 형식이 바뀌었습니다.');
  const ranks = {}, missing = [];
  for (const [lg, f] of Object.entries(LEAGUE_FILES)) {
    if (SEASONAL.includes(lg) && !gm.formats.some(x => x.cup === lg)) { missing.push(lg); continue; }
    const t = await getFile(get, repo, sha, `src/data/rankings/${f}.json`, SEASONAL.includes(lg));
    if (t === null) missing.push(lg); else ranks[lg] = parseJson(t, `PvPoke ${LEAGUE_KO[lg]} 순위`);
  }
  return { sha, gm, ranks, missing };
}

export async function getEvents(get) {
  const repo = 'bigfoott/ScrapedDuck', sha = await headOf(get, repo, 'data');
  return { sha, list: parseJson(await getFile(get, repo, sha, 'events.json'), 'ScrapedDuck 이벤트') };
}

function csv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') { row.push(cell); cell = ''; if (c === '\n') { rows.push(row); row = []; } }
    else if (c !== '\r') cell += c;
  }
  const head = rows.shift() || [];
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const CSV = ['pokemon_species', 'pokemon_species_names', 'move_names', 'pokemon_forms', 'pokemon_form_names', 'types', 'type_names'];
export async function getPokeApi(get) {
  const repo = 'PokeAPI/pokeapi', sha = await headOf(get, repo, 'master'), out = {};
  for (const f of CSV) {
    out[f] = csv(await getFile(get, repo, sha, `data/v2/csv/${f}.csv`));
    if (!out[f].length) throw new Stop(`PokeAPI ${f}: 내용이 비었습니다.`);
  }
  return out;
}
