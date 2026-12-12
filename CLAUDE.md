# airbnb-ledger 작업 규칙

## 저장소
- 사용하는 저장소: **https://github.com/Hessed124/airbnb-ledger** (`origin`, 기본 브랜치 `main`)
- 예전 저장소 `https://github.com/LVT0529/airbnb-ledger` 는 `legacy` 원격으로만 남겨 둔다. push 하지 않는다.

## 최신화 점검 (각 단계마다 반드시 실행)
아래 Git 작업 흐름의 **모든 단계(1~5) 직전**에 로컬 코드가 GitHub 최신 상태인지 점검한다.

```
git fetch origin
git status -sb                                         # 미커밋 변경, 현재 브랜치 확인
git rev-list --left-right --count HEAD...origin/main   # "앞섬  뒤처짐" 커밋 수
```

- **뒤처짐 0** → 그대로 진행.
- **뒤처짐 > 0** (다른 기기·사람이 먼저 push함)
  - `main` 에 있으면: `git pull --ff-only origin main`
  - 작업 브랜치에 있으면: `git merge origin/main` 으로 최신 main 을 반영한 뒤 `pnpm build` 를 다시 돌린다.
- **fast-forward 불가 / 충돌 발생** → 임의로 해결하지 말고 멈춘 뒤 사용자에게 상황을 알린다.
- **예상하지 못한 미커밋 변경**이 있으면 덮어쓰지 말고 사용자에게 먼저 확인한다.
- 점검 결과(최신 / N개 커밋 반영함)를 단계 진행 보고에 한 줄로 포함한다.
- merge·push 후에는 `git rev-list --left-right --count main...origin/main` 이 `0 0` 인지 확인해 로컬과 GitHub 가 같은지 검증한다.

## Git 작업 흐름 (매 작업마다 따른다)
1. **작업 시작 전 최신화** — *최신화 점검 후*
   - `git fetch origin` → `git switch main` → `git pull --ff-only origin main`
2. **작업 브랜치에서 수정** — *최신화 점검 후*
   - `git switch -c <type>/<짧은-설명>` (예: `feat/expense-copy`, `fix/calendar-tz`)
3. **검증** — *최신화 점검 후* (뒤처졌으면 최신 main 반영 후 검증)
   - `pnpm build` 가 통과해야 한다 (tsc 타입 체크 포함). 실패하면 push/merge 하지 않고 먼저 고친다.
   - UI 변경은 개발 서버(`.claude/launch.json` 의 `dev`)로 화면을 확인한다.
4. **커밋 & push** — *최신화 점검 후*
   - 커밋 메시지는 기존 스타일을 따른다: `feat: …`, `fix: …`, `chore: …` (한국어 설명)
   - `git push -u origin <작업 브랜치>`
5. **main 에 merge 후 push** — *최신화 점검 후*
   - `git switch main` → `git pull --ff-only origin main` → `git merge --no-ff <작업 브랜치>` → `git push origin main`
   - merge 충돌이 나면 임의로 해결하지 말고 사용자에게 알린다.
   - 완료 후 작업 브랜치 삭제: `git branch -d <작업 브랜치>` / `git push origin --delete <작업 브랜치>`
   - 마지막으로 `main...origin/main` 이 `0 0` 인지 확인한다.
6. 작업이 끝나면 push 와 merge 결과(커밋 해시, 브랜치, 최신화 점검 결과)를 사용자에게 보고한다.

## 주의
- `main` 에 push 하면 `.github/workflows/deploy.yml` 이 실행되어 배포된다.
- `.env.local`, `scripts/auth-state-*.json` 등 비밀 파일은 절대 커밋하지 않는다.
- force push(`--force`) 는 사용자가 명시적으로 요청할 때만 한다.

## 개발 환경 (Windows)
- Node.js / pnpm / git 이 PATH 에 안 잡히면 셸에서 PATH 를 다시 읽는다:
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`
- 개발 서버: `.claude/launch.json` 의 `dev` (http://localhost:5173)
- Supabase 는 운영 DB 에 직접 붙는다. 개발 중 데이터 수정/삭제에 주의한다.
