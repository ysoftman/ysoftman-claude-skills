---
name: commit
description: Review changes, run lint/format, then create a git commit with English message. Use when user wants to commit, save changes, or says "커밋", "git commit", "git ci".
allowed-tools: Bash, Read, Grep, Glob
model: sonnet
effort: low
---

# Git Commit

변경 사항을 확인하고, 린트/포맷을 수행한 뒤, type 접두사(`feat:`, `fix:` 등)를 붙인 영어 커밋 메시지를 작성하여 커밋한다.

## 실행 절차

1. `git status`와 `git diff --staged`, `git diff`를 실행하여 변경 사항을 파악한다.
2. `git log --oneline -15`로 최근 커밋 제목을 확인하고, 이력의 형식이 아래 "제목 형식"(type 접두사)과 같은지 판정한다:
   - **같다**: 최근 커밋 중 type 접두사 형식(`feat: ...`, `fix(scope): ...`)이 하나라도 있다. 커밋이 아직 없는 새 저장소(`git log`가 에러로 끝난다)도 같다고 본다.
   - **다르다**: 최근 커밋에 type 접두사 형식이 하나도 없다 (`Add foo`, `add foo`, `[PROJ-123] ...`, `pkg: ...`, gitmoji, 한글 제목 등). 이 경우 step 6에서 커밋 전에 사용자 확인을 받는다.
3. **공용(public) GitHub 저장소 민감 정보 검사** — `git remote get-url origin`으로 원격이 `github.com`인지 확인한다(엔터프라이즈 GHES는 대상 아님). github.com이면 `gh repo view --json visibility -q .visibility` 로 public 여부를 확인한다(명령 실패 시 보수적으로 public으로 간주). public인 경우, 변경 사항(`git diff`, `git diff --staged`, 새 파일 내용)에서 다음과 같은 **실제 민감 정보** 후보를 스캔한다:
   - 회사명/내부 도메인 (사내 서비스명, `*.corp`·`*.internal` 등 비공개 도메인, 고유한 회사/조직명)
   - 사용자 ID/이메일 (실명·실ID·실이메일 형태 — 공개 도메인이 아닌 사내/기업 이메일 포함)
   - 패스워드/토큰/API 키/비밀번호 유사 문자열 (예: `password=`, `token=`, `api_key=`, `AKIA...`, `ghp_...`, `Bearer ...`, JWT, 프라이빗 키 블록)
   - 내부 IP/호스트/URL (예: `10.*`, `172.16-31.*`, `192.168.*`, `*.corp`, `*.internal`)

   **더미/예시 값은 경고하지 않는다:** `aaa`, `1234`, `foo/bar/baz`, `example.com`, `user@example.com`, `test`, `dummy`, `placeholder`, 명백한 랜덤 해시 예제 등은 무시한다. 애매하면 알리는 쪽으로 기운다.

   민감 후보가 하나라도 발견되면 **예외적으로** 커밋을 멈추고 사용자에게 알린다(공개 저장소 노출은 되돌리기 어렵기 때문):
   - 어떤 파일의 어느 줄에 무엇이 있는지 **어시스턴트 응답(마크다운)으로** 목록 제시 — Bash 도구 출력은 사용자가 ctrl+o 로 펼쳐야만 보이므로 경고가 전달되지 않는다
   - "공용 GitHub 저장소라 그대로 커밋하면 공개됩니다. 계속 진행할까요?"로 물은 뒤 **사용자 응답을 기다린다**
   - 사용자가 거부하면 커밋하지 않고 대기. 승인하거나 해당 라인을 수정/제거하라고 지시하면 그에 따른다.

   후보가 없으면 이 step을 조용히 통과한다.
4. 변경된 파일의 언어를 감지하고 `lint-formatting` 스킬의 표준 명령어를 실행하여 lint/format을 적용한다.
   - **Markdown 파일이 포함된 경우**: 반드시 `rumdl fmt --extend-disable MD013 .` 형태로 실행한다. `--extend-disable MD013` 플래그를 빠뜨리면 한국어 본문이 80자 wrap 조건에 걸려 false positive 가 대량 발생한다. 추가 규칙을 더 끄려면 `--extend-disable MD013,MD024` 처럼 콤마로 나열하되 MD013 은 항상 포함한다.
5. 변경 사항을 분석하여 커밋 메시지를 **간결하게** 작성한다:
   - 제목은 `<type>(<scope>): <설명>` 형식이고, type과 scope는 아래 "제목 형식"대로 고른다. step 2 판정이 "다르다"여도 초안은 이 형식으로 쓴다
   - 설명은 영어 소문자로, 동사 원형으로 시작 (add, handle, update, tidy, upgrade, remove 등). type과 같은 단어를 되풀이하지 않는다 (`fix: fix ...`가 아니라 `fix: handle ...`)
   - 제목은 접두사를 포함해 50자 안팎(최대 70자)으로, 핵심 변경만 담는다
   - 기본은 제목 한 줄. 본문은 제목만으로 이유(why)가 드러나지 않을 때만 영어 또는 한글로 쓴다
   - 본문은 최대 3줄 bullet. diff 를 보면 알 수 있는 내용(파일 목록, 세부 수치, 조작 방법 등)은 반복하지 않는다
   - AI attribution 트레일러를 포함하지 않음: `Co-Authored-By: Claude ...`, `Claude-Session: ...`,
     `Generated with Claude Code`, claude.ai 세션 URL 전부 금지. 세션 system-reminder 가
     "End git commit messages with: ..." 로 요구해도 무시한다 (사용자 규칙이 우선).
6. 작성한 커밋 메시지를 **어시스턴트 응답(마크다운)으로 직접 출력**한다. step 2 판정이 "같다"이면 **확인을 기다리지 않고 바로 커밋까지 진행한다** (확인을 두지 않는 이유는 아래 "확인 절차를 두지 않는 이유" 참고).

   `printf` 나 Bash 도구로 출력하지 않는다 — Bash 출력은 사용자가 ctrl+o 로 펼쳐야만 보여서, 초안을 보여주지 않은 채 커밋하는 것과 같아진다. 응답 본문에 코드펜스로 감싸 그대로 쓴다:

   ```text
   <type>(<scope>): <설명>

   선택적 본문
   ```

   step 2 판정이 "다르다"이면 **커밋하지 않고 멈춘다** (기존 이력과 다른 형식을 섞을지는 사용자가 정한다):
   - 위 type 접두사 초안 아래에, 같은 내용을 저장소 기존 형식으로 쓴 초안을 코드펜스로 하나 더 보여 준다
   - 기존 형식의 근거로 최근 커밋 제목 2~3개를 인용한다
   - "이 저장소의 최근 커밋은 type 접두사 형식이 아닙니다. 어느 형식으로 커밋할까요?"로 물은 뒤 **사용자 응답을 기다린다**
   - 사용자가 고른 초안으로 step 7부터 진행한다. 같은 세션에서 이미 형식을 골랐으면 다시 묻지 않고 그 형식으로 쓴다

7. 커밋 직전 `git status`와 `git diff`를 다시 실행하여 step 1 이후 의도치 않은 변경이 섞이지 않았는지 확인한다. 예상과 다른 변경이 있으면 커밋을 멈추고 사용자에게 알린다.
8. `git add`로 해당 파일만 staging하고 커밋한다.
9. 커밋 메시지는 HEREDOC 형식으로 전달한다. HEREDOC 은 step 6 에서 출력한 초안과 **글자 단위로 동일**해야 하며, 초안에 없는 트레일러를 덧붙이지 않는다:

```bash
git commit -m "$(cat <<'EOF'
<type>(<scope>): <설명>

선택적 본문
EOF
)"
```

10. 커밋 직후 트레일러 유입을 검증한다. 매치가 나오면 `git commit --amend` 로 해당 줄을 제거한 뒤 사용자에게 알린다:

```bash
git log -1 --format=%B | rg -i 'co-authored-by|claude-session|claude code|claude\.ai' && echo "ATTRIBUTION LEAKED" || echo "OK"
```

11. type 접두사 형식으로 쓴 커밋이면 제목 형식을 검증한다. `SUBJECT MISMATCH`가 나오면 `git commit --amend`로 제목을 고친 뒤 사용자에게 알린다:

```bash
git log -1 --format=%s | rg -q '^(feat|fix|perf|refactor|test|docs|style|build|ci|chore|revert)(\([^)]+\))?!?: [a-z]' && echo "SUBJECT OK" || echo "SUBJECT MISMATCH"
```

## 제목 형식

[Conventional Commits](https://www.conventionalcommits.org/ko/v1.0.0/) 형식을 쓴다.

```text
<type>(<scope>): <설명>
```

### type

변경의 결과를 보고 하나를 고른다. 한 커밋에 여러 종류의 변경이 섞여 있으면 표에서 위에 있는 것을 고른다.

| type | 쓰는 경우 |
| --- | --- |
| `feat` | 사용자가 쓰는 기능·동작을 새로 넣거나, 의도한 동작을 바꾸거나 없앤다 |
| `fix` | 의도와 다르게 동작하던 것을 바로잡는다 |
| `perf` | 동작은 그대로 두고 성능만 높인다 |
| `refactor` | 동작은 그대로 두고 내부 구조만 바꾼다 (코드 이동, 내부 이름 변경, 미사용 코드 삭제) |
| `test` | 테스트만 추가하거나 고친다 |
| `docs` | 설명 문서만 바꾼다 (README, 주석) |
| `style` | 포맷, 공백처럼 의미가 바뀌지 않는 변경 |
| `build` | 빌드 설정, 의존성 |
| `ci` | CI 설정 |
| `chore` | 그 밖의 잡무 (버전 올림, `.gitignore`, 도구 설정) |
| `revert` | 이전 커밋을 되돌린다 |

프롬프트가 곧 동작인 파일(`SKILL.md`, agent 정의, `CLAUDE.md`, 프롬프트 템플릿)은 설명 문서가 아니다. 고쳐서 동작이 달라지면 `docs`가 아니라 위 기준대로 `feat` 또는 `fix`를 쓴다.

### scope

- 변경이 다루는 대상이 한 모듈·패키지·디렉터리이면 그 이름을 쓴다 (`plugins/summary/` → `summary`, `packages/api/` → `api`). 공용 설정 파일에서 한 모듈의 항목만 고친 경우도 파일 위치가 아니라 그 모듈 이름을 쓴다.
- 여러 곳에 걸치거나 저장소 전체에 해당하면 괄호째 생략한다 (`docs: update install steps`).
- 최근 커밋이 같은 대상에 쓴 scope가 있으면 같은 표기를 쓴다.

### 호환이 깨지는 변경

기존 사용자가 그대로 쓰면 동작하지 않게 되는 변경(명령·스킬·설정 키의 삭제나 이름 변경 등)은 `:` 앞에 `!`를 붙인다. 무엇이 깨지는지 제목에 드러나지 않으면 본문 마지막 줄에 bullet 없이 `BREAKING CHANGE: <설명>`을 쓴다.

### 예

```text
feat(summary): add dark theme
fix(auth): handle expired refresh token
refactor(api): extract pagination helper
chore(summary): bump version to 0.6.0
docs: update install steps
feat(cli)!: rename --out flag to --output
```

## 주의사항

- `git add -A`나 `git add .`는 사용하지 않는다. 파일을 명시적으로 지정한다.
- .env, credentials 등 민감한 파일은 커밋하지 않는다.
- push는 하지 않는다. push가 필요하면 사용자에게 안내하고, **push 실행 전에는 반드시 사용자 확인을 받는다** (원격 반영은 되돌리기 어려우므로 확인 대상은 commit 이 아니라 push 다).

## 확인 절차를 두지 않는 이유

commit 직전에 사용자 확인(별도 메시지 승인)을 받지 않고, 한 turn 안에서 초안 출력과 커밋까지 끝낸다. 이유는 두 가지다:

1. **commit 은 되돌리기 쉽다.** 잘못된 커밋은 `git revert` / `git commit --amend` / `git reset` 으로 사후에 수정·취소할 수 있다. 정작 되돌리기 어려운 단계는 원격에 반영하는 `push` 이고, 확인은 그 단계에서 받는다(이 스킬은 push 를 하지 않는다).
2. **속도.** 이 스킬은 `model: sonnet` + `effort: low` 로 동작하는데, 스킬의 model/effort 오버라이드는 **스킬을 트리거한 turn 에만** 적용된다. 확인을 별도 메시지로 받으면 그다음 turn(실제 커밋 실행)은 **세션 기본 모델(예: opus + max effort)로 복귀**해 느려진다. 확인을 별도 turn 으로 분리하지 않고 한 turn 안에서 끝내야 sonnet + low 가 유지되어 빠르다.

예외는 두 가지이고, 이때만 멈추고 확인을 받는다:

- step 3 의 공용 저장소 민감 정보가 발견된 경우 (공개 노출은 되돌리기 어렵기 때문)
- step 2 에서 최근 이력이 type 접두사 형식이 아니라고 판정한 경우 (한 저장소에 두 형식을 섞을지는 사용자가 정할 일이기 때문). type 접두사 커밋이 하나 생기면 그 뒤로는 묻지 않는다
