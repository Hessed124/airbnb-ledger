# airbnb-ledger 작업 규칙

## 저장소
- 사용하는 저장소: **https://github.com/Hessed124/airbnb-ledger** (`origin`, 기본 브랜치 `main`)
- 예전 저장소 `https://github.com/LVT0529/airbnb-ledger` 는 `legacy` 원격으로만 남겨 둔다. push 하지 않는다.

## Git 작업 흐름 (매 작업마다 따른다)
1. **작업 시작 전 최신화**
   - `git fetch origin` → `git switch main` → `git pull --ff-only origin main`
2. **작업 브랜치에서 수정**
   - `git switch -c <type>/<짧은-설명>` (예: `feat/expense-copy`, `fix/calendar-tz`)
3. **검증**
   - `pnpm build` 가 통과해야 한다 (tsc 타입 체크 포함). 실패하면 push/merge 하지 않고 먼저 고친다.
   - UI 변경은 개발 서버(`.claude/launch.json` 의 `dev`)로 화면을 확인한다.
4. **커밋 & push**
   - 커밋 메시지는 기존 스타일을 따른다: `feat: …`, `fix: …`, `chore: …` (한국어 설명)
   - `git push -u origin <작업 브랜치>`
5. **main 에 merge 후 push**
   - `git switch main` → `git pull --ff-only origin main` → `git merge --no-ff <작업 브랜치>` → `git push origin main`
   - merge 충돌이 나면 임의로 해결하지 말고 사용자에게 알린다.
   - 완료 후 작업 브랜치 삭제: `git branch -d <작업 브랜치>` / `git push origin --delete <작업 브랜치>`
6. 작업이 끝나면 push 와 merge 결과(커밋 해시, 브랜치)를 사용자에게 보고한다.

## 주의
- `main` 에 push 하면 `.github/workflows/deploy.yml` 이 실행되어 배포된다.
- `.env.local`, `scripts/auth-state-*.json` 등 비밀 파일은 절대 커밋하지 않는다.
- force push(`--force`) 는 사용자가 명시적으로 요청할 때만 한다.

## 개발 환경 (Windows)
- Node.js / pnpm / git 이 PATH 에 안 잡히면 셸에서 PATH 를 다시 읽는다:
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`
- 개발 서버: `.claude/launch.json` 의 `dev` (http://localhost:5173)
- Supabase 는 운영 DB 에 직접 붙는다. 개발 중 데이터 수정/삭제에 주의한다.
