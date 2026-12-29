"""실행: python3 -I tools/test/test_fetch_result.py (네트워크 필요 없음. gh를 가짜로 바꿔 돌린다)"""
import contextlib, datetime, importlib.util, io, json, pathlib, shutil, tempfile, unittest

spec = importlib.util.spec_from_file_location('fetch_result', pathlib.Path(__file__).parent.parent / 'fetch_result.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
NOW, COMMIT, MAIN = datetime.datetime(2027, 1, 4, 22, tzinfo=datetime.timezone.utc), 'c' * 40, 'a' * 40  # 1월 5일 07:00 KST
TITLE = '<title>앱</title><p>화면</p>'


class Fetch(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir, self.n = pathlib.Path(d.name), 0
        self.live, self.app, self.record = self.dir / 'live', self.dir / 'backup', self.dir / 'record.json'
        self.files = {f: f'새 {f}'.encode() for f in m.FILES}
        self.files['index.html'] = TITLE.encode()
        self.live.mkdir()
        for f, b in self.files.items():
            (self.live / f).write_bytes(b)
        (self.live / 'data.js').write_bytes('옛 파일'.encode())
        self.backup()
        self.save()
        self.runs = [self.a_run(5, '2027-01-04T18:20:00Z')]
        self.result = {'verdict': '배포 가능', 'summary': '요약', 'runId': 5, 'runAttempt': 1, 'event': 'schedule', 'branch': 'main', 'headSha': MAIN, 'mainSha': MAIN,
                       'outputCommit': COMMIT, 'files': {f: m.sha(b) for f, b in self.files.items()}}
        self.expired, self.auto, self.ahead, self.prs, self.calls = False, COMMIT, 1, [], []
        m.gh = self.gh

    def backup(self):
        shutil.rmtree(self.app, ignore_errors=True)
        shutil.copytree(self.live, self.app)

    def save(self):
        self.record.write_text(json.dumps({'time': 'x', 'runId': 1, 'outputCommit': 'b' * 40, 'files': m.hashes(m.read_app(self.live))}))

    def a_run(self, i, at, **k):
        return {'id': i, 'created_at': at, 'status': 'completed', 'conclusion': 'success', 'event': 'schedule', 'head_branch': 'main', 'head_sha': MAIN, 'run_attempt': 1,
                'path': '.github/workflows/update-data.yml', 'html_url': f'https://x/{i}', **k}

    def gh(self, *a):
        self.calls.append(a)
        if a[:2] == ('run', 'download'):
            if self.expired:
                raise m.Stop('산출물이 만료됨')
            (pathlib.Path(a[a.index('-D') + 1]) / 'result.json').write_text(json.dumps(self.result), encoding='utf-8')
            return b''
        if a[:2] == ('pr', 'list'):
            return json.dumps(self.prs).encode()
        if a[0] == 'pr':
            return b'https://x/pr'
        path = a[-1].split('pogo-mini-app/')[1]
        if '/runs?' in path:
            return json.dumps({'workflow_runs': self.runs}).encode()
        if path.startswith('actions/runs/'):
            return json.dumps(next(r for r in self.runs if str(r['id']) == path.split('/')[-1])).encode()
        if 'matching-refs' in path:
            return json.dumps([1] if self.auto else []).encode()
        if path.startswith('compare/'):
            return json.dumps({'ahead_by': self.ahead, 'files': [1] * self.ahead}).encode()
        if path.startswith('git/ref/'):
            return json.dumps({'object': {'sha': self.auto}}).encode()
        name, ref = path.split('contents/')[1].split('?ref=')
        self.assertEqual(ref, MAIN if name == 'index.html' else COMMIT)
        return self.files[name]

    def run_it(self, do, want, text, *more):
        s = io.StringIO()
        args = [do, '--out', str(self.out)] + ([] if do == 'pr' else ['--app', str(self.app if do == 'fetch' else self.live), '--record', str(self.record)])
        with contextlib.redirect_stdout(s):
            code = m.main(args + list(more), NOW)
        self.assertEqual(code, want, s.getvalue())
        self.assertIn(text, s.getvalue())
        return s.getvalue()

    def go(self, want, text='', *more):
        self.n += 1
        self.out = self.dir / f'out{self.n}'
        self.said = self.run_it('fetch', want, text, *more)
        self.assertEqual((self.out / 'upload').exists(), want == 0)

    def test_whole_folder(self):
        """폴더째 바꾸는 앱에 올려도 9개가 남고, 백업으로 되돌릴 수 있다"""
        old = m.read_app(self.live)
        self.go(0, '바뀐 파일: data.js')
        site = self.dir / 'site'

        def update(folder):  # mini-app update: 폴더 전체로 교체
            shutil.rmtree(site, ignore_errors=True)
            shutil.copytree(folder, site)
        update(self.out / 'upload')
        self.assertEqual(m.read_app(site), self.files)
        self.assertEqual(m.read_app(self.live), old)  # 확인하기 전에는 작업 폴더를 바꾸지 않는다
        update(self.app)
        self.assertEqual(m.read_app(site), old)
        update(self.out / 'upload')
        self.run_it('finish', 0, '맞췄습니다')
        self.assertEqual(m.read_app(self.live), self.files)
        rec = json.loads(self.record.read_text())
        self.assertEqual((rec['time'], rec['outputCommit'], len(rec['files'])), ('2027-01-05T07:00:00+09:00', COMMIT, 9))
        self.backup()
        self.go(10, '올릴 것 없음')  # 같은 결과를 두 번 올리지 않는다

    def test_app_folder(self):
        for f in ('sprites-2.webp', 'moves.js'):
            keep = (self.app / f).read_bytes()
            (self.app / f).unlink()
            self.go(1, f)
            (self.app / f).write_bytes(b'')
            self.go(1, f)
            (self.app / f).write_bytes(keep)
        (self.app / 'action.md').write_text('x')
        self.go(1, '모르는 파일이 있습니다: action.md')

    def test_other_files_must_match(self):
        for f in m.REST:
            keep = (self.live / f).read_bytes()
            (self.live / f).write_bytes(b'other')
            self.backup()
            self.save()
            self.go(1, f'{f}이(가) 검사에 쓴 버전과 다릅니다')
            self.go(1, f, '--test-app')
            (self.live / f).write_bytes(keep)

    def test_test_app_title(self):
        (self.live / 'index.html').write_bytes(TITLE.replace('앱', '시험').encode())
        self.backup()
        self.save()
        self.go(1, '검사에 쓴 버전과 다릅니다')
        self.go(0, '', '--test-app')
        self.assertIn('시험', (self.out / 'upload/index.html').read_text(encoding='utf-8'))

    def test_record(self):
        (self.app / 'data.js').write_bytes(b'other')
        self.go(1, '마지막 배포 기록과 다릅니다: data.js')
        self.record.unlink()
        self.go(1, '--first')
        self.go(0, '', '--first')
        self.run_it('finish', 1, '백업한 뒤에 바뀌었습니다')
        self.assertFalse(self.record.exists())

    def test_finish_checks_upload(self):
        self.go(0)
        (self.out / 'upload/moves.js').write_bytes(b'x')
        self.run_it('finish', 1, 'upload 폴더가')
        self.assertEqual((self.live / 'data.js').read_bytes(), '옛 파일'.encode())

    def test_verdicts(self):
        self.result['verdict'] = '변경 없음'
        self.go(0, '바뀐 파일: data.js')  # 지난번 올리기가 실패했어도 맞춰진다
        self.result.update(verdict='사람 확인 필요', outputCommit=None)
        self.go(2, '사람 확인 필요')

    def test_result_must_match_run(self):
        for change in ({'verdict': '중단'}, {'outputCommit': None}, {'outputCommit': 'main'}, {'files': {}}, {'runId': 4}, {'runAttempt': 2}, {'event': 'workflow_dispatch'},
                       {'branch': 'x'}, {'headSha': 'd' * 40}, {'mainSha': 'd' * 40}):
            keep, self.result = self.result, {**self.result, **change}
            self.go(1, '앱에 올리지 마세요')
            self.result = keep
        self.files['moves.js'] = b'x'
        self.go(1, '해시가 기록과 다릅니다')

    def test_link_even_if_expired(self):
        self.expired = True
        self.go(1, 'https://x/5')

    def test_only_todays_schedule(self):
        good, late = self.runs[0], '2027-01-04T20:00:00Z'
        for runs, text in (([], '예약 실행이 없습니다'), ([self.a_run(5, '2027-01-04T12:00:00Z', event='workflow_dispatch')], '예약 실행이 없습니다'),
                           ([self.a_run(5, late, event='workflow_dispatch')], '예약 실행이 없습니다'), ([self.a_run(5, '2027-01-04T18:16:00Z')], '예약 실행이 없습니다'),
                           ([good, self.a_run(6, late, conclusion='failure')], '실패했습니다'), ([good, self.a_run(6, late, status='in_progress', conclusion=None)], '끝나지 않았습니다')):
            self.runs = runs
            self.go(1, text)

    def test_run_id(self):
        self.go(1, '직접 실행한 회차가 아닙니다', '--run-id', '5')
        self.result.update(runId=6, event='workflow_dispatch')
        hand = lambda **k: self.a_run(6, '2027-01-03T20:00:00Z', event='workflow_dispatch', **k)
        for k, want in (({}, 0), ({'head_branch': 'x'}, 1), ({'path': '.github/workflows/other.yml'}, 1), ({'conclusion': 'failure'}, 1)):
            self.runs.append(hand(**k))
            self.go(want, '', '--run-id', '6')
            self.runs.pop()
        self.record.write_text(json.dumps({**json.loads(self.record.read_text()), 'runId': 7}))
        self.runs.append(hand())
        self.go(1, '더 나중 회차', '--run-id', '6')

    def test_pr(self):
        self.go(0)
        did = lambda: [c[1] for c in self.calls if c[0] == 'pr' and c[1] != 'list']
        self.run_it('pr', 0, 'PR 열림')
        self.prs = [{'number': 9, 'url': 'https://x/9'}]
        self.run_it('pr', 0, 'PR 고침')
        self.assertEqual(did(), ['create', 'edit'])
        self.auto = 'd' * 40
        self.run_it('pr', 1, '이번 출력 커밋')
        self.ahead = 0
        self.run_it('pr', 0, '이미 main에')
        self.auto = None
        self.run_it('pr', 0, 'data/auto가 없습니다')
        self.assertEqual(did(), ['create', 'edit'])


unittest.main()
