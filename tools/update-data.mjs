#!/usr/bin/env node
// 데이터 갱신. 보통은 GitHub Actions(.github/workflows/update-data.yml)가 돌린다. Node 22, 설치할 패키지 없음.
//   node tools/update-data.mjs            최신 원본으로 갱신. 통과했을 때만 파일을 바꾼다
//   node tools/update-data.mjs --dry-run  만들고 검사만 한다
//   node tools/update-data.mjs --check    지금 있는 파일이 마지막 갱신 그대로이고 문제가 없는지 본다 (원본을 받지 않음)
//   --accept <확인번호,...>  사람이 확인한 항목을 받아들인다. 번호는 출력에 나온다
//   --result <파일>          판정과 요약을 JSON으로도 남긴다
//   --pvpoke <커밋>          PvPoke의 특정 커밋으로 만든다 (비교용)
// 끝난 코드: 0 = 통과 또는 변경 없음, 2 = 사람 확인 필요, 1 = 중단. 1과 2에서는 파일을 바꾸지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchText, getPvp, getEvents, getPokeApi, Stop, Unreachable, LEAGUE_KO } from './lib/sources.mjs';
import { loadApp, renderData, renderLeagues, renderMoves, renderEvents, renderSprites, DATA_FILES } from './lib/app-files.mjs';
import { makeNames, NeedApi } from './lib/names.mjs';
import { buildPvp, pvpSummary } from './lib/pvp.mjs';
import { buildEvents, eventEdits, readSource, kstNow } from './lib/events.mjs';
import { check, checkState, changedFiles, sha256 } from './lib/check.mjs';

const STATE = 'tools/data-state.json';
const TMP = '.data-update-tmp'; // 만드는 동안의 임시 폴더이자 동시 실행을 막는 잠금
const PVP_FILES = DATA_FILES.filter(f => f !== 'events.js');
class Broken extends Error {} // 되돌리지 못해 파일이 섞였을 수 있는 경우

function replaceAll(root, files, io) {
  const tmp = path.join(root, TMP), names = Object.keys(files), at = f => path.join(root, f), bak = f => path.join(tmp, 'old-' + path.basename(f));
  for (const f of names) fs.copyFileSync(at(f), bak(f));
  try {
    for (const f of names) io.rename(path.join(tmp, path.basename(f)), at(f));
    for (const f of names) if (sha256(fs.readFileSync(at(f))) !== sha256(files[f])) throw new Error(`${f}의 내용이 만든 것과 다릅니다`);
  } catch (e) {
    const stuck = [];
    for (const f of names) try { io.copy(bak(f), at(f)); } catch { stuck.push(f); }
    if (stuck.length) throw new Broken(`파일을 바꾸다 실패했고(${e.message}) 되돌리지도 못했습니다: ${stuck.join(', ')}. ${TMP}의 old- 파일이나 git restore로 되돌리세요.`);
    throw new Stop(`파일을 바꾸다 실패해 원래대로 되돌렸습니다: ${e.message}`);
  }
}

export async function run({ root, args = [], get = fetchText, now = Date.now(), log = console.log, io = {} }) {
  io = { rename: fs.renameSync, copy: fs.copyFileSync, ...io };
  const WITH = ['--accept', '--result', '--pvpoke'], flag = n => args.includes(n), value = n => flag(n) ? args[args.indexOf(n) + 1] : undefined;
  const tmp = path.join(root, TMP), disk = f => fs.readFileSync(path.join(root, f));
  const result = { verdict: '중단', changed: [], stateChanged: false, notChecked: [], sources: {}, files: {} }, lines = [];
  const say = s => { lines.push(s); log(s); };
  const section = (t, l, max = 30) => { if (l.length) say(`\n${t}\n${l.slice(0, max).map(x => `- ${x}`).join('\n')}${l.length > max ? `\n- 외 ${l.length - max}건` : ''}`); };
  let locked = false, code = 1;
  try {
    const wrong = args.filter((a, i) => !['--dry-run', '--check', ...WITH].includes(a) && !WITH.includes(args[i - 1]));
    if (wrong.length) throw new Stop(`모르는 옵션입니다: ${wrong.join(' ')}`);
    try { fs.mkdirSync(tmp); locked = true; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      throw new Stop(`다른 갱신이 실행 중이거나 지난 실행이 중간에 끊겼습니다. 실행 중인 것이 없으면 git restore . 로 파일을 되돌리고 ${TMP} 폴더를 지운 뒤 다시 실행하세요.`);
    }
    let state;
    try { state = JSON.parse(disk(STATE)); } catch { throw new Stop(`${STATE}을 읽을 수 없습니다.`); }
    const stateBad = checkState(state);
    if (stateBad.length) throw new Stop(...stateBad);
    const edited = changedFiles(disk, state); // 마지막 갱신 뒤에 사람이 고쳤거나 옛 버전이 섞인 파일

    if (flag('--check')) {
      const { bad } = check({ read: disk, state });
      for (const f of edited) bad.push(`${f}: 마지막 갱신에서 만든 파일과 다릅니다.`);
      if (bad.length) throw new Stop(...bad);
      result.verdict = '변경 없음';
      say('결과: 통과. 지금 있는 파일은 마지막 갱신 그대로이고 문제가 없습니다.');
      return code = 0;
    }
    const app = loadApp(f => disk(f).toString());
    const accept = new Set((value('--accept') || '').split(/[\s,]+/).filter(Boolean)), used = new Set();

    // 한쪽 원본에 연결하지 못하면 다른 쪽만 갱신한다. 순위와 이벤트는 파일과 갱신일이 따로라 서로 어긋나지 않는다.
    // 받은 내용이 이상한 경우(Stop)는 원본 형식이 바뀐 신호일 수 있어 전부 멈춘다.
    const down = [], reach = async (what, f) => {
      try { return await f(); } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
        down.push(`${what} (${e.message})`); result.notChecked.push(what);
        return null;
      }
    };
    let pvpSrc = await reach('순위·기술', () => getPvp(get, value('--pvpoke')));
    let evSrc = await reach('이벤트', async () => { const { sha, list } = await getEvents(get); return { sha, ...readSource(list) }; });
    if (pvpSrc) result.sources.pvpoke = pvpSrc.sha;
    if (evSrc) result.sources.scrapedduck = evSrc.sha;

    // 한글 이름 사전(PokeAPI)은 앱에 없는 이름이 나왔을 때만 받는다
    const pool = [...app.POGO_GL, ...app.POGO_MEGA_ONLY, ...app.POGO_EXTRA_POOL];
    let names = makeNames(null, pool), api = null;
    const loadApi = async () => { if (!api) { api = await getPokeApi(get); names = makeNames(api, pool); } };
    const withNames = async (what, f) => {
      try { return f(); } catch (e) { if (!(e instanceof NeedApi)) throw e; }
      return reach(`${what}: 새 이름을 찾을 PokeAPI`, async () => { await loadApi(); return f(); });
    };
    if (app.POGO_EVENTS.some(e => !/[가-힣]/.test(e.name))) try { await loadApi(); } catch (e) { if (!(e instanceof Unreachable)) throw e; }

    const today = kstNow(now).slice(0, 10), files = {}, summary = [], review = [], info = [], ask = [];
    const next = structuredClone(state);
    if (edited.some(f => PVP_FILES.includes(f))) {
      if (!pvpSrc) throw new Stop(`${edited.join(', ')}이(가) 마지막 갱신과 다른데 PvPoke에 연결하지 못해 맞는지 확인할 수 없습니다.`);
      await loadApi(); // 고친 이름이 공식 이름과 맞는지 본다
    }
    if (edited.length) info.push(`마지막 갱신 뒤에 바뀐 파일이 있습니다: ${edited.join(', ')}`);
    // events.js가 다르면 사람이 고친 것인지 옛 파일이 섞인 것인지 알 수 없다. 차이를 하나씩 확인받는다
    const edits = edited.includes('events.js') ? eventEdits(state.approved.events, app.POGO_EVENTS) : [];
    for (const a of edits) if (accept.has(a.code)) used.add(a.code); else ask.push(a);
    if (ask.length) info.push('events.js에서 직접 고친 것이 아니면 확인번호를 넣지 말고 events.js를 마지막 갱신의 파일로 되돌리세요.');
    if (!edits.length) app.POGO_EVENTS = structuredClone(state.approved.events);

    const pvp = pvpSrc && await withNames('순위·기술', () => buildPvp(app, pvpSrc, names));
    if (pvp) {
      const { data, frozen, review: r } = pvp, dates = app.POGO_LEAGUE_UPDATED || {};
      review.push(...r); ask.push(...pvp.ask.filter(a => !accept.has(a.code) || !used.add(a.code)));
      next.frozen = Object.fromEntries(frozen.map(l => [l, state.frozen[l] || dates[l] || app.POGO_UPDATED]));
      const make = (date, league) => {
        const d = { ...app, ...data, POGO_UPDATED: date, POGO_LEAGUE_UPDATED: league };
        return { 'data.js': renderData(d), 'leagues.js': renderLeagues(d), 'moves.js': renderMoves(d), 'sprite-sheets.js': renderSprites(d) };
      };
      const kept = Object.fromEntries(frozen.filter(l => dates[l]).map(l => [l, dates[l]])), sameDate = make(app.POGO_UPDATED, kept);
      if (PVP_FILES.some(f => sameDate[f] !== disk(f).toString())) {
        Object.assign(files, make(today, next.frozen)); // 유지하는 리그는 화면에 예전 갱신일이 그대로 나온다
        summary.push(...pvpSummary(app, { ...app, ...data }));
        next.sources.pvpoke = pvpSrc.sha;
      }
      for (const l of frozen) info.push(`${LEAGUE_KO[l]}: PvPoke에서 끝나거나 사라져 ${next.frozen[l]} 데이터를 그대로 유지합니다. 다른 컵으로 바꾸거나 뺄지는 사람이 정합니다.`);
    } else pvpSrc = null;
    const ev = evSrc && await withNames('이벤트', () => buildEvents(app, state, evSrc, names, now, accept));
    if (ev) {
      if (JSON.stringify(ev.events) !== JSON.stringify(state.approved.events) || JSON.stringify(ev.state) !== JSON.stringify(state.events)) next.sources.scrapedduck = evSrc.sha;
      next.events = ev.state;
      summary.push(...ev.summary); review.push(...ev.review); ask.push(...ev.ask);
      for (const c of ev.used) used.add(c);
    } else evSrc = null;
    if (!pvp && !ev) throw new Stop('순위와 이벤트를 모두 확인하지 못했습니다.', ...down);

    const rows = ev ? ev.events : app.POGO_EVENTS;
    if (JSON.stringify(rows) !== JSON.stringify(state.approved.events)) next.approved = { updated: ev ? today : state.approved.updated, events: rows };
    files['events.js'] = renderEvents({ POGO_EVENTS_UPDATED: next.approved.updated, POGO_EVENTS: rows });

    for (const f of Object.keys(files)) if (files[f] === disk(f).toString()) delete files[f];
    result.changed = Object.keys(files);
    next.files = Object.fromEntries(DATA_FILES.map(f => [f, sha256(files[f] ?? disk(f))]));
    if (JSON.stringify(next) !== JSON.stringify(state)) files[STATE] = JSON.stringify(next, null, 1) + '\n';

    // 임시 폴더에 쓴 파일을 다시 읽어 검사한다
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(tmp, path.basename(f)), t);
    const staged = f => files[f] === undefined ? disk(f) : fs.readFileSync(path.join(tmp, path.basename(f)));
    const r = check({ read: staged, state: next, before: app, beforeRead: disk, pvp: pvpSrc, src: evSrc?.events, oldState: state, official: api && names.official });
    if (r.bad.length) throw new Stop(...r.bad);
    for (const a of r.ask) if (accept.has(a.code)) used.add(a.code); else ask.push(a);
    const unknown = [...accept].filter(c => !used.has(c));
    if (unknown.length) throw new Stop(`맞는 항목이 없는 확인번호입니다: ${unknown.join(', ')}. 그사이 원본이 바뀌었을 수 있으니 새 결과를 다시 확인하세요.`);

    if (ask.length) {
      result.verdict = '사람 확인 필요'; code = 2;
      result.ask = ask;
      say('결과: 사람 확인 필요. 파일은 바꾸지 않았고 앱에도 올리면 안 됩니다.');
      section('먼저 확인할 것', ask.map(a => `[${a.code}] ${a.text}`), 200);
      say(`\n모두 맞으면 확인번호를 넣어 다시 실행합니다: ${ask.map(a => a.code).concat([...used]).join(',')}`);
    } else {
      if (!flag('--dry-run') && Object.keys(files).length) replaceAll(root, files, io);
      result.verdict = result.changed.length ? '배포 가능' : '변경 없음'; code = 0;
      result.stateChanged = STATE in files;
      say(`결과: ${result.verdict}${flag('--dry-run') ? ' (시험 실행이라 파일은 바꾸지 않음)' : ''}`);
      say(result.changed.length ? `바뀐 앱 파일: ${result.changed.join(', ')}` : '바뀐 앱 파일: 없음');
      if (used.size) say(`사람이 확인한 항목: ${[...used].join(', ')}`);
    }
    result.files = next.files;
    if (down.length) section('[주의] 연결하지 못해 확인하지 못한 원본. 기존 데이터와 갱신일을 유지합니다', down);
    section('달라진 내용', summary);
    section('알림', info);
    section('나중에 사람이 볼 것', review, 200);
    return code;
  } catch (e) {
    const list = e instanceof Stop ? e.problems : e instanceof Unreachable ? [`원본에 연결하지 못했습니다: ${e.message}`] : e instanceof Broken ? [e.message] : [`예상하지 못한 오류: ${e.stack || e}`];
    result.verdict = '중단'; result.changed = [];
    if (e instanceof Broken) locked = false; // 백업을 남긴다
    say(`결과: 중단. ${e instanceof Broken ? '파일이 섞였을 수 있습니다. 이 폴더의 파일을 쓰지 마세요.' : '기존 파일은 바꾸지 않았습니다.'}`);
    section('이유', list, 20);
    return code = 1;
  } finally {
    if (locked) fs.rmSync(tmp, { recursive: true, force: true });
    if (value('--result')) fs.writeFileSync(value('--result'), JSON.stringify({ ...result, exitCode: code, summary: lines.join('\n') }, null, 1) + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href)
  process.exitCode = await run({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args: process.argv.slice(2) });
