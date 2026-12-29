"""build 잡의 결과를 정리한다: python3 -I tools/ci/pack.py <출력 폴더>
통과했으면 데이터 파일을 함께 담고, 앱이 써야 할 커밋이 이미 있는지(main 또는 data/auto) 찾는다. 없으면 publish가 새로 만든다."""
import datetime, hashlib, json, os, pathlib, shutil, subprocess, sys

APP = ['data.js', 'leagues.js', 'moves.js', 'events.js', 'sprite-sheets.js']
ALL = APP + ['tools/data-state.json']
REST = ['index.html', 'cpm.js', 'sprites-1.webp', 'sprites-2.webp']  # 앱에 함께 있는 파일. 피클의 폴더가 검사에 쓴 버전과 같은지 본다
out, env = pathlib.Path(sys.argv[1]), os.environ
out.mkdir(parents=True, exist_ok=True)
path = out / 'result.json'
sha = lambda b: hashlib.sha256(b).hexdigest()
r = json.loads(path.read_text()) if path.exists() else {'verdict': '중단', 'summary': '갱신을 시작하기 전에 멈췄습니다. 실행 기록을 확인하세요.', 'files': {}}
passed = env.get('CODE') == '0' and r['verdict'] in ('배포 가능', '변경 없음')
if not passed and r['verdict'] != '사람 확인 필요':
    r['verdict'] = '중단'
r.update(runId=int(env.get('GITHUB_RUN_ID') or 0), runAttempt=int(env.get('GITHUB_RUN_ATTEMPT') or 0), event=env.get('GITHUB_EVENT_NAME', ''),
         time=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), headSha=env.get('GITHUB_SHA', ''), branch=env.get('GITHUB_REF_NAME', ''), mainSha=env.get('MAIN', ''), outputCommit=None)
publish = False
if passed:
    now = {f: sha(pathlib.Path(f).read_bytes()) for f in ALL}
    r['files'] = {**{f: now[f] for f in APP}, **{f: sha(pathlib.Path(f).read_bytes()) for f in REST}}
    r['stateSha256'] = now['tools/data-state.json']
    def same(commit):
        got = [subprocess.run(['git', 'show', f'{commit}:{f}'], capture_output=True) for f in ALL]
        return all(g.returncode == 0 and sha(g.stdout) == now[f] for g, f in zip(got, ALL))
    r['outputCommit'] = next((c for c in (env.get('MAIN'), env.get('AUTO')) if c and same(c)), None)
    publish = r['outputCommit'] is None
    if publish:
        (out / 'files').mkdir(exist_ok=True)
        for f in ALL:
            shutil.copyfile(f, out / 'files' / pathlib.Path(f).name)
path.write_text(json.dumps(r, ensure_ascii=False, indent=1) + '\n')
if env.get('GITHUB_OUTPUT'):
    with open(env['GITHUB_OUTPUT'], 'a') as f:
        f.write(f'publish={str(publish).lower()}\n')
print(r['verdict'], '게시 필요' if publish else '게시 없음', r['outputCommit'] or '')
