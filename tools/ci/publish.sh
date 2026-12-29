#!/usr/bin/env bash
# 사용법: publish.sh <main SHA> <data/auto SHA 또는 빈칸> <build 산출물 폴더>
# 허용된 파일만 해시를 확인해 복사하고 data/auto에 push한다. 데이터 파일은 실행하지 않는다.
set -euo pipefail
main=$1 auto=${2:-} out=$3
bash "$(dirname "$0")/merge-base.sh" "$main" "$auto"
files=(data.js leagues.js moves.js events.js sprite-sheets.js)
put() { # 산출물 이름, 저장소 경로, 기대 해시
  [ -f "$out/files/$1" ] && [ ! -L "$out/files/$1" ] && [ "$(sha256sum < "$out/files/$1" | cut -d' ' -f1)" = "$3" ] || { echo "::error::$1의 해시가 기록과 다릅니다."; exit 1; }
  cp "$out/files/$1" "$2"
}
for f in "${files[@]}"; do put "$f" "$f" "$(jq -r --arg f "$f" '.files[$f]' "$out/result.json")"; done
put data-state.json tools/data-state.json "$(jq -r .stateSha256 "$out/result.json")"
git add -- "${files[@]}" tools/data-state.json
if ! git diff --cached --quiet; then
  git commit -q -m "데이터 갱신 $(TZ=Asia/Seoul date +%F)" -m "실행 ${GITHUB_RUN_ID:-로컬}"
fi
# 만들기 시작한 뒤에 main이나 data/auto가 바뀌었으면 올리지 않는다
now() { git ls-remote origin "refs/heads/$1" | cut -f1; }
if [ "$(now main)" != "$main" ] || [ "$(now data/auto)" != "$auto" ]; then
  echo "::error::그사이 main이나 data/auto가 바뀌었습니다. 다시 실행하세요."
  exit 1
fi
# force가 아니므로 이 사이에 바뀌어도 거절된다
git push -q origin HEAD:refs/heads/data/auto
echo "commit=$(git rev-parse HEAD)" >> "${GITHUB_OUTPUT:-/dev/stdout}"
