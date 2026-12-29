// Actions의 게시 단계를 로컬 저장소로 돌려 본다 (네트워크 필요 없음)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP = ['data.js', 'leagues.js', 'moves.js', 'events.js', 'sprite-sheets.js'], STATE = 'tools/data-state.json';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pogo-ci-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work'), remote = path.join(dir, 'remote.git');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GITHUB_OUTPUT: '', GITHUB_RUN_ID: '7' };
  const cmd = (c, a, more = {}) => spawnSync(c, a, { cwd: work, encoding: 'utf8', env: { ...env, ...more } });
  const git = (...a) => { const r = cmd('git', a); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  fs.mkdirSync(path.join(work, 'tools'), { recursive: true });
  fs.cpSync(path.join(REPO, 'tools/ci'), path.join(work, 'tools/ci'), { recursive: true });
  const write = (f, s) => fs.writeFileSync(path.join(work, f), s);
  for (const f of [...APP, STATE, 'index.html', 'cpm.js', 'sprites-1.webp', 'sprites-2.webp']) write(f, `처음 ${f}\n`);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', '처음'); git('remote', 'add', 'origin', remote); git('push', '-q', 'origin', 'main');
  let n = 0;
  // build 잡: 합치고, 바꾸고, 정리한다
  const build = (edits, main = git('rev-parse', 'main'), auto = cmd('git', ['ls-remote', 'origin', 'refs/heads/data/auto']).stdout.split('\t')[0]) => {
    const out = path.join(dir, `out${++n}`); fs.mkdirSync(out);
    const m = cmd('bash', ['tools/ci/merge-base.sh', main, auto]);
    if (m.status) return { failed: m.stdout + m.stderr };
    for (const [f, s] of Object.entries(edits)) write(f, s);
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ verdict: Object.keys(edits).length ? '배포 가능' : '변경 없음', summary: '요약', files: {} }));
    const p = cmd('python3', ['-I', 'tools/ci/pack.py', out], { CODE: '0', MAIN: main, AUTO: auto });
    assert.equal(p.status, 0, p.stderr);
    git('checkout', '-q', '.');
    return { out, main, auto, result: JSON.parse(fs.readFileSync(path.join(out, 'result.json'))) };
  };
  const publish = b => cmd('bash', ['tools/ci/publish.sh', b.main, b.auto, b.out], { GITHUB_OUTPUT: path.join(dir, 'gh') });
  const auto = f => git('--git-dir', remote, 'show', `data/auto:${f}`);
  return { git, build, publish, auto, write, remote };
}
const needsPublish = b => b.result.outputCommit === null;

test('통과한 파일을 data/auto에 쌓고 main은 건드리지 않는다', t => {
  const x = setup(t), main = x.git('rev-parse', 'main');
  const a = x.build({ 'data.js': '둘째\n' }); assert.ok(needsPublish(a));
  let r = x.publish(a); assert.equal(r.status, 0, r.stdout + r.stderr);
  const first = x.git('--git-dir', x.remote, 'rev-parse', 'data/auto');
  assert.equal(x.auto('data.js'), '둘째'); assert.equal(x.git('--git-dir', x.remote, 'rev-parse', 'main'), main);
  const same = x.build({}); assert.equal(same.result.outputCommit, first); // 바뀐 것이 없으면 이미 있는 커밋을 가리킨다
  const b = x.build({ 'events.js': '셋째\n' }); r = x.publish(b); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([x.auto('data.js'), x.auto('events.js')], ['둘째', '셋째']); // 머지가 늦어도 이어진다
  x.git('--git-dir', x.remote, 'merge-base', '--is-ancestor', first, 'data/auto');
});
test('PR이 머지된 뒤에는 main에서 이어 간다', t => {
  const x = setup(t); assert.equal(x.publish(x.build({ 'data.js': '둘째\n' })).status, 0);
  x.git('checkout', '-q', 'main'); x.git('fetch', '-q'); x.git('merge', '-q', '--no-ff', '-m', '머지', 'origin/data/auto'); x.git('push', '-q', 'origin', 'main');
  assert.equal(x.build({}).result.outputCommit, x.git('rev-parse', 'main'));
  const r = x.publish(x.build({ 'moves.js': '넷째\n' })); assert.equal(r.status, 0, r.stderr); assert.equal(x.auto('moves.js'), '넷째');
});
test('해시가 다르거나, 그사이 data/auto가 바뀌었거나, 데이터가 아닌 파일이 섞이면 올리지 않는다', t => {
  const x = setup(t), a = x.build({ 'data.js': '둘째\n' }), b = x.build({ 'data.js': '다른 실행\n' });
  fs.writeFileSync(path.join(a.out, 'files/data.js'), '바꿔치기\n'); assert.notEqual(x.publish(a).status, 0);
  assert.equal(x.publish(b).status, 0);
  const c = x.build({ 'data.js': '셋째\n' }, b.main, ''); assert.notEqual(x.publish(c).status, 0); assert.equal(x.auto('data.js'), '다른 실행');
  x.git('fetch', '-q'); x.git('checkout', '-q', '-B', 'tmp', 'origin/data/auto'); x.write('index.html', '<script>'); x.git('add', '-A'); x.git('commit', '-qm', 'x'); x.git('push', '-q', 'origin', 'tmp:data/auto');
  assert.match(x.build({}).failed, /데이터가 아닌 파일/);
});
test('만드는 사이에 main이 바뀌면 올리지 않는다. 결과 기록에는 앱 파일 9개의 해시가 있다', t => {
  const x = setup(t), a = x.build({ 'data.js': '둘째\n' }); assert.equal(Object.keys(a.result.files).length, 9);
  x.git('checkout', '-q', 'main'); x.write('index.html', '새 화면'); x.git('commit', '-qam', '화면'); x.git('push', '-q', 'origin', 'main');
  const r = x.publish(a); assert.notEqual(r.status, 0); assert.match(r.stdout, /그사이 main이나/); assert.equal(x.git('ls-remote', 'origin', 'refs/heads/data/auto'), '');
});
test('main과 data/auto가 충돌하면 멈춘다', t => {
  const x = setup(t); assert.equal(x.publish(x.build({ 'events.js': '자동\n' })).status, 0);
  x.git('checkout', '-q', 'main'); x.write('events.js', '사람\n'); x.git('commit', '-qam', '사람'); x.git('fetch', '-q');
  assert.match(x.build({}).failed, /충돌합니다/);
});
