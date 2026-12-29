#!/usr/bin/env bash
# 사용법: merge-base.sh <main SHA> <data/auto SHA 또는 빈칸>
# 아직 main에 머지되지 않은 data/auto의 데이터를 이어받는다. build와 publish가 같은 출발점을 쓴다.
set -euo pipefail
main=$1 auto=${2:-}
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git checkout -q --detach "$main"
[ -n "$auto" ] || exit 0
if ! git merge -q --no-edit -m "main 반영" "$auto"; then
  git merge --abort || true
  echo "::error::main과 data/auto의 데이터가 충돌합니다. '데이터 갱신' PR에서 충돌을 풀고 머지한 뒤 다시 실행하세요."
  exit 1
fi
# data/auto가 데이터 말고 다른 파일을 바꿨다면 쓰지 않는다
extra=$(git diff --name-only "$main" HEAD | grep -vxE 'data\.js|leagues\.js|moves\.js|events\.js|sprite-sheets\.js|tools/data-state\.json' || true)
if [ -n "$extra" ]; then
  echo "::error::data/auto에 데이터가 아닌 파일의 변경이 있습니다: $extra"
  exit 1
fi
