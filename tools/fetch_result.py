#!/usr/bin/env python3
"""피클이 쓰는 스크립트. 통과한 데이터로 앱 폴더 전체를 만들고, 배포 기록과 PR을 맞춘다.
Python 3 표준 라이브러리와 로그인된 gh만 쓴다. 앱에는 아무것도 올리지 않는다.

  fetch   --app <지금 앱 폴더의 백업> --record <배포 기록> --out <새 폴더>
          올릴 파일이 있으면 <새 폴더>/upload에 앱 파일 9개를 모두 넣는다
            --run-id N   주인이 확인번호로 다시 실행한 회차 (없으면 오늘 03:17 KST 이후의 예약 실행)
            --first      배포 기록이 아직 없는 첫 실행
            --test-app   테스트 앱 전용. index.html의 <title> 글자가 다른 것을 허용한다
  finish  --app <앱 폴더> --record <배포 기록> --out <fetch의 폴더>
          올린 앱을 눈으로 확인한 뒤에만 쓴다. 앱 폴더를 올린 파일로 바꾸고 배포 기록을 남긴다
  pr      --out <fetch의 폴더>
          data/auto가 이번 출력 커밋일 때만 "데이터 갱신" PR을 열거나 고친다

끝난 코드
  0   됐다. fetch에서는 <새 폴더>/upload의 9개를 한 번에 올린다
  10  앱이 이미 최신이다. 올리지 않는다 (fetch)
  2   사람 확인 필요. 올리지 않는다 (fetch)
  1   멈춘다
"""
import argparse, datetime, hashlib, json, os, pathlib, re, subprocess, sys, tempfile

REPO, WORKFLOW = 'hyungil-kim-act/pogo-mini-app', 'update-data.yml'
DATA = ['sprite-sheets.js', 'moves.js', 'leagues.js', 'data.js', 'events.js']
REST = ['index.html', 'cpm.js', 'sprites-1.webp', 'sprites-2.webp']
FILES = DATA + REST
KST = datetime.timezone(datetime.timedelta(hours=9))
sha = lambda b: hashlib.sha256(b).hexdigest()
untitled = lambda b: re.sub(rb'<title>[^<]*</title>', b'<title></title>', b, count=1)


class Stop(Exception):
    pass


def gh(*args):
    p = subprocess.run(['gh', *args], capture_output=True)
    if p.returncode:
        raise Stop(f'gh {args[0]} 실패: {p.stderr.decode(errors="replace").strip()[:300]}')
    return p.stdout


api = lambda path: json.loads(gh('api', f'repos/{REPO}/{path}'))
raw = lambda f, commit: gh('api', '-H', 'Accept: application/vnd.github.raw', f'repos/{REPO}/contents/{f}?ref={commit}')


def read_app(folder):
    """앱 폴더의 파일 9개. 하나라도 없거나 비었거나 모르는 파일이 있으면 멈춘다 (올리면 폴더 전체가 앱이 된다)."""
    bad = [f for f in FILES if not (folder / f).is_file() or (folder / f).is_symlink() or not (folder / f).stat().st_size]
    if bad:
        raise Stop(f'{folder}에 없거나 비어 있는 파일이 있습니다: {", ".join(bad)}')
    extra = [p.name for p in folder.iterdir() if p.name not in FILES and not p.name.startswith('.')]
    if extra:
        raise Stop(f'{folder}에 모르는 파일이 있습니다: {", ".join(sorted(extra))}')
    return {f: (folder / f).read_bytes() for f in FILES}


hashes = lambda files: {f: sha(files[f]) for f in FILES}


def pick_run(run_id, now):
    if run_id:
        r = api(f'actions/runs/{run_id}')
        if r['event'] != 'workflow_dispatch':
            raise Stop(f'직접 실행한 회차가 아닙니다({r["event"]}). {r["html_url"]}')
    else:
        day = now.astimezone(KST)
        since = day.replace(hour=3, minute=17, second=0, microsecond=0)
        at = lambda r: datetime.datetime.fromisoformat(r['created_at'].replace('Z', '+00:00'))
        runs = [r for r in api(f'actions/workflows/{WORKFLOW}/runs?event=schedule&branch=main&per_page=20')['workflow_runs'] if r['event'] == 'schedule' and since <= at(r) <= now]
        if not runs:
            raise Stop(f'오늘({day:%Y-%m-%d}) 03:17 이후의 예약 실행이 없습니다. https://github.com/{REPO}/actions/workflows/{WORKFLOW}')
        r = max(runs, key=at)
    print(f'실행: {r["html_url"]}', flush=True)  # 산출물을 못 받아도 링크는 남는다
    if r['path'].split('@')[0] != f'.github/workflows/{WORKFLOW}' or r['head_branch'] != 'main':
        raise Stop('main의 "데이터 갱신" 실행이 아닙니다.')
    if r['status'] != 'completed':
        raise Stop('실행이 아직 끝나지 않았습니다.')
    if r['conclusion'] != 'success':
        raise Stop(f'실행이 실패했습니다({r["conclusion"]}).')
    return r


def fetch(o, now):
    if o.out.exists() and any(o.out.iterdir()):
        raise Stop(f'{o.out} 폴더가 비어 있지 않습니다. 새 폴더를 쓰세요.')
    app = read_app(o.app)
    last = json.loads(o.record.read_text(encoding='utf-8')) if o.record.exists() else None
    if last is None and not o.first:
        raise Stop(f'배포 기록 {o.record}이 없습니다. 주인이 시킨 첫 실행일 때만 --first를 씁니다.')
    if last and last['files'] != hashes(app):
        raise Stop(f'앱 폴더가 마지막 배포 기록과 다릅니다: {", ".join(f for f in FILES if last["files"].get(f) != sha(app[f]))}')
    r = pick_run(o.run_id, now)
    if last and r['id'] < last['runId']:
        raise Stop('이미 더 나중 회차를 배포했습니다.')
    o.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        gh('run', 'download', str(r['id']), '-R', REPO, '-n', 'data-result', '-D', t)
        res = json.loads((pathlib.Path(t) / 'result.json').read_text(encoding='utf-8'))
    for name, a, b in (('실행 번호', res['runId'], r['id']), ('시도 횟수', res['runAttempt'], r['run_attempt']), ('시작한 방식', res['event'], r['event']),
                       ('브랜치', res['branch'], r['head_branch']), ('시작 커밋', res['headSha'], r['head_sha']), ('main 커밋', res['mainSha'], r['head_sha'])):
        if a != b:
            raise Stop(f'결과 기록의 {name}이(가) 실행과 다릅니다: {a}, {b}')
    commit = res.get('outputCommit') or ''
    (o.out / 'summary.md').write_text(f'{res["summary"]}\n\n실행: {r["html_url"]}\n출력 커밋: {commit or "없음"}\n', encoding='utf-8')
    print(f'판정: {res["verdict"]}\n\n{res["summary"]}\n')
    if res['verdict'] == '사람 확인 필요':
        return 2
    if res['verdict'] not in ('배포 가능', '변경 없음'):
        raise Stop(f'올릴 수 없는 판정입니다: {res["verdict"]}')
    if not re.fullmatch(r'[0-9a-f]{40}', commit) or sorted(res['files']) != sorted(FILES):
        raise Stop('결과 기록에 출력 커밋이나 파일 해시가 없습니다.')
    for f in REST:
        if sha(app[f]) == res['files'][f]:
            continue
        if f == 'index.html' and o.test_app:
            real = raw(f, res['mainSha'])
            if sha(real) == res['files'][f] and untitled(real) == untitled(app[f]):
                continue
        raise Stop(f'{f}이(가) 검사에 쓴 버전과 다릅니다. main의 파일을 먼저 앱에 올려야 합니다.')
    new = dict(app)
    for f in DATA:
        new[f] = raw(f, commit)
        if sha(new[f]) != res['files'][f]:
            raise Stop(f'{f}: 받은 파일의 해시가 기록과 다릅니다.')
    todo = [f for f in DATA if new[f] != app[f]]
    plan = {'runId': r['id'], 'verdict': res['verdict'], 'outputCommit': commit, 'before': hashes(app), 'files': hashes(new)}
    if todo:  # 다 만들고 다시 읽어 확인한 뒤에만 upload라는 이름을 붙인다
        part = o.out / 'upload.part'
        part.mkdir()
        for f in FILES:
            (part / f).write_bytes(new[f])
        if hashes(read_app(part)) != plan['files']:
            raise Stop('올릴 폴더가 만든 것과 다릅니다.')
    (o.out / 'plan.json').write_text(json.dumps(plan, indent=1), encoding='utf-8')
    if todo:
        part.rename(o.out / 'upload')
    print(f'출력 커밋: {commit}')
    if not todo:
        print('올릴 것 없음. 앱이 이미 이 결과와 같습니다.')
        return 10
    print(f'바뀐 파일: {", ".join(todo)}\n올릴 폴더: {o.out / "upload"} (파일 9개를 한 번에 모두 올리세요)')
    return 0


def finish(o, now):
    plan = json.loads((o.out / 'plan.json').read_text(encoding='utf-8'))
    app = read_app(o.app)
    if hashes(app) != plan['before']:
        raise Stop('앱 폴더가 백업한 뒤에 바뀌었습니다. 바꾸지 않았습니다.')
    if plan['files'] != plan['before']:
        new = read_app(o.out / 'upload')
        if hashes(new) != plan['files']:
            raise Stop('upload 폴더가 만든 뒤에 바뀌었습니다. 바꾸지 않았습니다.')
        for f in DATA:
            part = o.app / f'.{f}.part'
            part.write_bytes(new[f])
            os.replace(part, o.app / f)
    if hashes(read_app(o.app)) != plan['files']:
        raise Stop('앱 폴더를 새 파일로 바꾸지 못했습니다.')
    part = o.record.with_name(o.record.name + '.part')
    part.write_text(json.dumps({'time': now.astimezone(KST).isoformat(timespec='seconds'), 'runId': plan['runId'], 'outputCommit': plan['outputCommit'], 'files': plan['files']}, indent=1), encoding='utf-8')
    os.replace(part, o.record)
    print(f'앱 폴더와 배포 기록을 맞췄습니다: {o.record}')
    return 0


def pr(o, now):
    plan = json.loads((o.out / 'plan.json').read_text(encoding='utf-8'))
    if not api('git/matching-refs/heads/data/auto'):
        print('PR 필요 없음. data/auto가 없습니다.')
        return 0
    diff = api('compare/main...data/auto')
    if not diff['ahead_by'] or not diff['files']:
        print('PR 필요 없음. data/auto는 이미 main에 있습니다.')
        return 0
    head = api('git/ref/heads/data/auto')['object']['sha']
    if head != plan['outputCommit']:
        raise Stop(f'data/auto({head})가 이번 출력 커밋({plan["outputCommit"]})이 아닙니다. PR을 건드리지 않았습니다.')
    body = str(o.out / 'summary.md')
    found = json.loads(gh('pr', 'list', '-R', REPO, '--head', 'data/auto', '--base', 'main', '--state', 'open', '--json', 'number,url'))
    if not found:
        print('PR 열림:', gh('pr', 'create', '-R', REPO, '--head', 'data/auto', '--base', 'main', '--title', '데이터 갱신', '--body-file', body).decode().strip())
    elif plan['verdict'] == '배포 가능':
        gh('pr', 'edit', str(found[0]['number']), '-R', REPO, '--body-file', body)
        print('PR 고침:', found[0]['url'])
    else:
        print('PR 그대로 둠:', found[0]['url'])
    return 0


def main(argv=None, now=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = a.add_subparsers(dest='do', required=True)
    for name in ('fetch', 'finish', 'pr'):
        s = sub.add_parser(name)
        s.add_argument('--out', required=True, type=pathlib.Path)
        if name != 'pr':
            s.add_argument('--app', required=True, type=pathlib.Path)
            s.add_argument('--record', required=True, type=pathlib.Path)
        if name == 'fetch':
            s.add_argument('--run-id', type=int)
            s.add_argument('--first', action='store_true')
            s.add_argument('--test-app', action='store_true')
    o = a.parse_args(argv)
    try:
        return {'fetch': fetch, 'finish': finish, 'pr': pr}[o.do](o, now or datetime.datetime.now(datetime.timezone.utc))
    except (Stop, OSError, KeyError, TypeError, ValueError) as e:
        print(f'중단: {e}' + ('\n앱에 올리지 마세요.' if o.do == 'fetch' else ''))
        return 1


if __name__ == '__main__':
    sys.exit(main())
