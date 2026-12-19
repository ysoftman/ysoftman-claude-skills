# summary mod

Claude Code 세션에서 지금 무슨 일이 일어나고 있는지 한 패널에 모아 보여 주는 mod 다.

| 박스      | 내용                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 헤더      | 진행 중인 일: ⏳ 메인 턴, 🔧 스킬, 🤖 서브에이전트, 백그라운드 작업(spinner + 실행 중인 개수와 그중 가장 오래 돈 작업의 시간, 예: `⠋ 1 bg 12m`), 📝 recent 요약 생성                                                                                                                                                                                                                                                                                                             |
| scheduled | session cron 과 다음 실행 시각. 3개를 넘으면 `▲`/`▼` 로 스크롤하고 제목에 `1-3/4` 처럼 위치를 보인다. cron 이 있을 때만 보인다                                                                                                                                                                                                                                                                                                                                                   |
| recent    | 끝난 턴마다 한 줄 요약 (haiku), 경과·소요 시간, 토큰. 요약이 열보다 길면 mod 가 칸 단위로 줄을 나눈다                                                                                                                                                                                                                                                                                                                                                                            |
| commands  | Claude 와 서브에이전트가 실행한 Bash 명령 최근 10개 중 5줄과 소요 시간 (spinner 실행 중, `✓` 성공, `✗` 실패, `■` plugin 이 막은 명령, 서브에이전트 명령은 흐린 `@<이름>`). 여러 줄 명령은 줄을 `↵` 로 이어 한 행에 보인다. 실행 중인 백그라운드 작업은 목록 위 고정 행(spinner + 설명 + `bg` + 실행 시간, 그 아래 흐린 줄에 마지막 출력 한 줄)으로 3개까지 보이고, 끝나면 목록의 제자리에 흐린 `○ … bg` 로 남는다 (아래 "백그라운드 작업"). 목록 위 휠이나 `▲`/`▼` 로 스크롤한다 |
| git       | 브랜치, upstream, ahead/behind, 최근 커밋, 현재 브랜치의 열린 PR (아래 "PR 줄")                                                                                                                                                                                                                                                                                                                                                                                                  |
| skills    | 실행한 스킬과 모델. 서브에이전트가 로드한 스킬은 `@라벨` 을 붙여 따로 표시                                                                                                                                                                                                                                                                                                                                                                                                       |
| mcp       | 최근 호출한 MCP server 3개와 결과(spinner 실행 중, `✓` 성공, `✗` 실패, `■` plugin 이 막은 호출), 호출 횟수, 마지막 tool, 지난 시간. 서브에이전트가 부른 호출은 `@<이름>`. server 이름의 `plugin_`, `claude_ai_` 접두어는 뺀다. `execute*` gateway tool 은 인자 `name` 에 담긴 실제 operation 을 보인다. 3개를 넘으면 `▲`/`▼` 로 스크롤한다. 호출이 있을 때만 보인다                                                                                                              |
| rtk       | rtk(Rust Token Killer) 가 줄인 토큰: 전체(`all`)와 현재 프로젝트(`project`)별로 절약 토큰 수, 절약률, 명령 수 (예: `all 849k saved 24.9% ×12123`). 절약률이 50% 이상이면 초록(굵게), 20% 이상이면 노랑, 그 밑은 흐리게 칠한다. `rtk gain -f json` 과 `rtk gain -p -f json` 을 세션 시작과 메인 턴이 끝날 때 읽는다. rtk 가 없거나 실행·파싱에 실패하면 박스를 그리지 않는다                                                                                                      |
| turn time | 메인 턴마다 걸린 시간 sparkline                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

서브에이전트는 Claude Code 하단 영역에서 본다(패널 헤더에는 실행 중인 개수만 `🤖 N agents` 로 나온다). 백그라운드로 띄운 작업은 도는 동안 헤더의 `⠋ N bg` 와 commands 박스 맨 위 고정 행에 보인다. 두 곳에서 같은 spinner 가 돈다.

## 배치

박스는 자주 보는 순서로 놓는다: 곧 실행될 일(scheduled) → 결과(recent, commands) → 저장소 상태(git) → 통계(skills, mcp, rtk, turn time). 지금 도는 백그라운드 작업은 박스를 따로 두지 않고 commands 맨 위에 둔다.

패널 폭과 상관없이 박스는 늘 한 열로 위에서 아래로 놓이고, 모두 패널 폭을 쓴다. 박스에는 테두리를 두르지 않는다. 박스 사이를 한 행 띄우고, 제목 행에서 제목 뒤로 박스 색 구분선(`recent ─────`)을 패널 끝까지 그어 윗 박스와 나눈다. 테두리를 두르면 박스마다 1행과 좌우 1칸씩이 더 든다. 제목 옆에 붙는 내용(git 의 브랜치 줄, turn time 통계)이 길어 구분선이 3칸도 못 들어가면 그 내용은 제목 아래 행으로 내려가고, 구분선은 제목 뒤에 그대로 남는다.

commands 목록 위에서 휠을 굴리면 목록만 움직이고 패널은 그대로다. 목록 밖이거나(백그라운드 고정 행 위도 목록 밖이다) 목록의 명령이 5개 이하면(스크롤할 게 없어 `▲`/`▼` 도 없다) 패널이 스크롤된다. 엔진은 박스별 휠 이벤트를 주지 않으므로, 패널을 그릴 때 목록이 놓인 행(헤더·rule·alerts·scheduled·recent 와 commands 박스 안 백그라운드 고정 행의 행 수로 계산)을 기억해 두고 휠이 그 행들 위일 때만 목록을 움직인다. 그 계산이 맞도록 recent 요약은 터미널이 아니라 mod 가 칸 단위로 줄을 나눈다(공백에서 끊고, 한 단어가 줄보다 길면 칸 단위로, 한글은 2칸). 줄마다 잘라서 그리므로 한 줄이 한 행이다. 휠이 닿지 않는 화면에서는 `▲`/`▼` 를 누른다(클릭, 또는 `ctrl+x tab` 후 Tab·Enter). 목록이 맨 위면 새 명령을 따라가고, 내려 보는 중이면 보던 줄이 그 자리에 남는다(가장 오래된 명령이 10개 밖으로 밀려나면 한 줄씩 밀린다). 권한 프롬프트에서 사람이 거부한 명령은 엔진이 오류와 같은 결과로 넘겨 `✗` 로 보인다.

## 백그라운드 작업

백그라운드로 띄운 작업은 메인 턴이 끝난 뒤에도 계속 돈다. 그동안 헤더에 `⠋ 1 bg 12m`(spinner, 실행 중인 개수와 그중 가장 오래 돈 작업의 시간)이 나오고, commands 박스의 목록 위에 작업마다 고정 행이 나온다. 백그라운드 작업도 명령의 한 가지라 박스를 따로 두지 않는다.

```text
commands  1-5/9                      ▲ ▼
⠋ Run the benchmark  bg 2h13m
  [3/8] qwen2.5-coder 41.2 tok/s
⠋ bun test --watch  bg 12m
✓ git status  0s
✓ bun run lint  3s
○ npm run dev  bg
✗ bun test  12s
✓ ls  0s
```

- 고정 행은 최근 명령 10개 제한과 목록 스크롤의 대상이 아니다. 다른 명령이 아무리 많이 실행돼도 작업이 도는 동안에는 남고, 휠과 `▲`/`▼` 는 그 아래 목록만 움직인다. 목록은 고정 행이 있어도 5줄을 보이고, 제목의 개수와 범위(`1-5/9`)는 목록의 명령만 센다.
- 고정 행은 먼저 시작한 순서로 3개까지 그리고, 넘치면 흐린 `+N more bg` 한 줄로 줄인다. 실행 중인 전체 개수는 헤더에 있다.
- 작업이 도는 동안 그것을 띄운 명령은 목록에 한 번 더 나오지 않는다. 작업이 끝나면 고정 행이 빠지고 명령이 목록의 제자리에 흐린 `○ … bg` 로 돌아온다(그 사이 10개 밖으로 밀렸으면 나오지 않는다).
- 고정 행과 목록 사이에 구분선은 없다. 노란 `bg` 와 그 뒤의 실행 시간으로 구분한다. 최근 명령이 하나도 없어도 실행 중인 작업이 있으면 고정 행을 그린다.
- 대상은 Bash 호출이 백그라운드에 남긴 shell 과, stop 이 알려 주는 진행 중 작업에서 서브에이전트를 뺀 것(monitor, workflow 등)이다. Bash 로 띄운 shell 은 호출 결과가 오는 즉시 보이고, 나머지는 그 턴이 끝날 때 보인다.
- 설명은 Bash 호출의 `description` 을 쓰고, 없거나 명령줄과 같으면 명령줄 첫 줄을 쓴다. stop 에서 처음 알게 된 작업은 엔진이 준 설명을 쓴다. 서브에이전트가 띄운 shell 은 목록의 명령처럼 흐린 `@<이름>` 을 붙인다. 폭이 좁으면 설명이 잘리고 `bg` 와 시간은 남는다.
- 시간은 1분 전까지 초, 그 뒤는 분, 1시간부터는 `2h13m` 로 그린다. Bash 호출이 시작된 때부터 세므로, 타임아웃이나 `ctrl+b` 로 나중에 백그라운드로 넘어간 명령도 처음부터 센다. stop 에서 처음 알게 된 작업은 그 stop 부터 센다. 이 표시가 생기기 전에 띄워 둔 작업(`/reload-plugins` 뒤에도 남는 예전 값)은 시작한 때를 몰라 `bg` 만 그린다.
- 행 앞의 표시는 목록의 실행 중 명령과 같은 spinner 다(같은 프레임, 같은 색). 헤더의 표시와 같이 돈다.
- 메인 턴이 쉬는 동안에도 spinner 는 돌고 시간은 갱신된다. 실행 중인 작업이 있고 패널이 보이는 동안 패널을 초당 5번 다시 그린다(메인 턴 작업 중의 초당 10번보다 느리게). 프레임은 시각에서 계산해 그동안 state 는 쓰지 않는다. 실행 중인 작업이 없으면 이전처럼 10초마다 그리고, 패널이 닫혔거나 다른 탭에 가려져 있으면 그리지 않는다.
- 흐린 둘째 줄은 작업이 마지막으로 출력한 한 줄이다. 패널이 보이는 동안 10초마다 출력 파일의 끝 2KB 를 읽어, 색·커서 제어 문자를 빼고 `\r` 로 덮어쓰는 진행 막대는 마지막 상태만 남긴다. 출력 파일 경로는 Bash 결과의 `backgroundOutputPath` 로 받는다. 엔진 타입에 `@internal` 로 표시된 필드라, 엔진이 주지 않으면 이 줄만 빠진다. 아직 출력이 없거나 파일을 읽지 못해도 그리지 않는다.
- 작업이 끝나면 헤더 표시와 고정 행이 빠지고 명령이 목록의 `○ … bg` 로 돌아온다. 끝난 것은 아래 길 중 먼저 오는 것으로 안다.
  - 출력 파일의 종료 줄: 엔진은 작업이 끝나면 출력 파일 끝에 빈 줄 하나 뒤 `[exited with code N]` 이나 `[killed]` 를 붙인다. 위의 10초 읽기에서 이 줄을 보면 코드 0 은 completed, 다른 코드는 failed, `[killed]` 는 killed 로 바꾼다. 흐린 둘째 줄은 종료 줄이 아니라 그 앞의 마지막 출력을 남긴다. 메인 턴이 쉬는 동안에도, `/reload-plugins` 뒤 state 에 실행 중으로 남은 예전 작업에도 적용돼 패널이 보이면 10초 안에 정리된다. 서브에이전트와 teammate 가 띄운 shell 도 이 길로 안다.
  - 작업 종료 알림: 메인 세션에 오는 `<task-notification>`(`prompt.submit` 의 `origin.kind` 가 `task-notification`)에서 `<task-id>` 와 `<status>`(completed, failed, killed)를 읽는다. 한 번에 여러 개가 와도 모두 읽고, 프롬프트는 바꾸지 않고 넘긴다. teammate 의 알림은 그 teammate 에게 가므로 이 길로 오지 않는다.
  - `TaskStop`: 성공하면 그 작업을 뺀다. `No task found with ID: <id>` 로 실패해도 엔진에 이미 없는 작업이니 뺀다. 다른 오류면 그대로 둔다.
  - classic `Stop`/`SubagentStop` 훅의 목록: 엔진이 준 상태를 그대로 따른다. 위 길로 끝났다고 본 작업도 엔진이 running 이라 하면 running 으로 돌아간다.
- 조직 관리 설정이 있어 내장 보안 플러그인 `cc-plugin-sec-default` 가 맨 바깥에 놓인 기기에서는 이 플러그인이 `classic.*` 이벤트를 사용자가 설치한 플러그인의 훅 앞에서 넘겨 버려, summary 의 classic `Stop`/`SubagentStop` 훅이 돌지 않는다(그 알림은 debug 로그에만 남는다). 그런 기기에서는 앞의 세 길로 끝난 작업을 알고, stop 으로만 알 수 있는 monitor·workflow 작업과 scheduled 박스의 세션 cron 은 나오지 않는다.

## PR 줄

git 박스에 현재 브랜치의 열린 PR 을 한 줄로 보여 준다. 예: `PR #12 ✅ approved · CI ✔ · 💬 2 unresolved`

| 항목                          | 표시                                                        |
| ----------------------------- | ----------------------------------------------------------- |
| draft                         | `✎ draft`                                                   |
| 리뷰                          | `✅ approved`, `❌ changes requested`, `👀 review required` |
| CI (마지막 커밋의 check 종합) | `CI ✔`, `CI ✗ failed`, `CI ⋯ running`, check 가 없으면 생략 |
| 미해결 리뷰 스레드            | `💬 N unresolved`, 0 이면 생략                              |

approve 됐고 draft 가 아니며 CI 가 통과했거나 없으면 `⇢ ready: merge it in the web UI` 와 PR URL 을 덧붙인다. 머지는 사람이 GitHub 웹 UI 에서 한다.

- `gh` 로그인과 GitHub (Enterprise 포함) remote 가 필요하다. remote 는 gh 처럼 `upstream`, `github`, `origin` 순으로 골라 그 호스트로 `gh api graphql` 을 한 번 부른다. gh 가 없거나 인증이 안 됐거나 열린 PR 이 없으면 줄을 그리지 않는다.
- 필수 리뷰 규칙이 없는 저장소(reviewDecision 없음)는 최신 리뷰에 approve 가 있고 change request 가 없으면 approved 로 본다.
- 남의 fork 에서 같은 브랜치 이름으로 연 PR 은 빼고, 내 fork 에서 연 PR 은 보여 준다.
- 네트워크 호출이라 세션 시작과 턴이 끝날 때 읽되, 직전 조회 후 60초가 안 됐으면 건너뛴다. Bash 로 `git push` 나 `gh pr ...` 를 실행한 직후, 브랜치가 바뀐 뒤 처음 끝나는 턴에는 바로 읽는다. 쉬는 동안 받은 approve 는 다음 턴이 끝날 때 보인다.

## 설치

`/plugin marketplace add ysoftman/ysoftman-claude-skills` 후 `/plugin install summary@ysoftman-claude-skills` 로 설치한다. 개발 중에는 이 폴더를 plugin 디렉터리로 바로 로드한다(hot reload). 둘 중 하나를 쓴다.

- `~/.claude/settings.json` 의 `env.CLAUDE_CODE_PLUGIN_DIRS` 에 이 폴더 경로를 넣는다 (여러 개면 `:` 로 구분).
- `claude --plugin-dir <이 폴더>` 로 실행한다.

myenv 의 `installclaudecode.sh` 는 이 mod 를 `ysoftman-claude-skills` marketplace 에서 설치하고, 아래 단축키도 그 키나 action 이 비어 있을 때만 `keybindings.json` 에 넣어 준다(예전 `app:toggleDiffPreSession` 바인딩은 옮겨 준다).

Claude Code 2.1.296 에서 확인했다 (PR 줄은 2.1.299, commands·scheduled 는 2.1.322, 백그라운드 작업 표시는 2.1.348 의 타입 파일과 테스트 kit 기준. 끝난 작업을 알아차리는 길과 `cc-plugin-sec-default` 기기에서 classic 훅이 돌지 않는 것은 2.1.348 에서 확인).

## 사용

Claude 를 시작하면 패널이 바로 열린다. 다만 엔진은 요청 없이 연 패널을 터미널이 144칸(전에 열어 두고 손으로 닫지 않았다면 110칸) 이상일 때만 그린다. 그보다 좁으면 터미널을 넓히거나 `/summary` 를 실행할 때 보인다. `/reload-plugins` 때는 다시 열지 않는다.

- `/summary`: 패널 열기/닫기. 다른 탭에 가려져 있으면 닫지 않고 앞으로 꺼낸다. 출력은 남기지 않는다.
- `/summary help`: 사용법. 단축키를 설정하지 않았으면 설정 방법도 보여 준다.
- `/panes`: 모든 mod 패널을 한꺼번에 숨기고, 다시 실행하면 숨기기 전에 열려 있던 패널만 다시 연다. 엔진에 패널 열 전체를 숨기는 action 이 없고 plugin 은 자기 패널만 닫을 수 있어서, 패널을 가진 mod(summary, rule-guard)가 각자 `/panes` 를 hook 해 실행마다 숨기기와 보이기를 번갈아 한다. 단축키(`ctrl+x h`)로 쓰라고 둔 명령이라 출력은 남기지 않는다.

## 단축키

plugin 은 단축키를 직접 등록할 수 없어, 각자 `~/.claude/keybindings.json` 에 추가해야 한다. `command:<이름>` action 은 그 슬래시 명령을 입력한 것처럼 실행하므로 `/summary` 를 키에 묶는다.

```json
{
  "$schema": "https://www.schemastore.org/claude-code-keybindings.json",
  "bindings": [
    {
      "context": "Chat",
      "bindings": {
        "ctrl+x s": "command:summary",
        "ctrl+x h": "command:panes"
      }
    },
    {
      "context": "Global",
      "bindings": {
        "ctrl+<": "pane:previous",
        "ctrl+shift+,": "pane:previous",
        "ctrl+>": "pane:next",
        "ctrl+shift+.": "pane:next"
      }
    }
  ]
}
```

이미 `keybindings.json` 이 있으면 파일을 덮어쓰지 말고, `"Chat"`·`"Global"` 블록의 `bindings` 에 위 줄만 추가한다(블록이 없으면 추가하고, 이미 다른 키에 묶은 action 이나 다른 action 에 쓰는 키는 건너뛴다). 예전에 넣은 `"Global"` 의 `"ctrl+x s": "app:toggleDiffPreSession"` 은 지운다.

바인딩하기 전에는 패널 하단과 프롬프트 아래 힌트 줄에 `/summary` 가 보이고, 바인딩하면 그 키가 보인다. 빠진 바인딩이 있으면 패널 하단에 넣을 줄과 함께 설정 안내가 나온다. Claude 에게 "set up shortcuts per the summary mod README"(또는 "summary mod README 대로 단축키 설정해줘") 라고 하면 위 바인딩을 대신 넣어 준다. 다른 키에 묶어도 그 키가 안내에 표시된다.

`ctrl+x h` 는 `/panes` 로 모든 mod 패널을 한꺼번에 숨기고 다시 보인다. 묶으면 패널 하단에 그 키가 `hide all` 로 보인다.

패널 탭 이동은 엔진 action `pane:previous`/`pane:next` 로 한다. 모든 mod 의 패널을 순서대로 돌고, 기본 키가 없어 `"Global"` 블록에 `"ctrl+<": "pane:previous"`, `"ctrl+>": "pane:next"` 처럼 묶는다(터미널에 따라 `ctrl+shift+,`/`ctrl+shift+.` 로 들어오므로 함께 묶어 둔다). 묶으면 패널 하단에 그 키가 `tabs` 로 보인다.
