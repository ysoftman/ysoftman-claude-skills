---
name: team
description: Start a temporary agent team for collaborative work. Keep the main agent focused on user interaction, coordination, monitoring, and final integration while delegating independent work to teammates whenever feasible. Use proactively when a task can be split across independent files, modules, or concerns. Also trigger when the user asks to work on multiple things at once, speed up a large task, or mentions "팀", "병렬", "parallel", "동시에", "나눠서".
argument-hint: "[병렬로 처리할 작업 설명]"
allowed-tools: Agent, ListAgents, SendMessage, TaskCreate, TaskUpdate, TaskList, TaskGet, TaskStop, Bash(git status:*), Bash(git diff:*), Bash(rg:*)
---

# Agent Team Mode

병렬 작업을 위한 에이전트 팀을 만들고 관리한다.

Input: $ARGUMENTS

## 런타임

팀을 만들거나 지우는 도구는 없다. 세션에는 **암묵적 팀 하나**만 있고, teammate 는 `Agent` 도구로 만든다.

| 하고 싶은 것 | 방법 |
|---|---|
| teammate 생성 | `Agent` 에 `name` 지정. pane 배치는 `teammateMode` 설정(`auto`/`tmux`/`iterm2`/`in-process`)이 처리한다 |
| 현재 팀원·상태 확인 | `ListAgents` — 각 행이 busy/idle 을 알려준다 |
| 브리핑·재배정 | `SendMessage({to: "<name>", message: ...})` |
| 완료된 teammate 재사용 | 같은 이름으로 `SendMessage` — 이전 transcript 에서 이어서 깨어난다 |
| teammate 종료 | `TaskStop({task_id: "<name>"})` |
| 작업 추적 | 1단계 소유권 표(`teammate`·`status` 컬럼). `TaskCreate`/`TaskUpdate`/`TaskList`/`TaskGet` 은 버전·설정에 따라 없을 수 있다 — 도구 목록에 있을 때만 함께 쓰고, 없으면 찾느라 시간을 쓰지 않는다 |

- `Agent` 의 `team_name` 은 deprecated(무시됨) — 넘기지 않는다.
- 서브에이전트는 기본 백그라운드로 돌고 완료 시 알림이 온다. `run_in_background` 를 명시하지 않는다 — 이 파라미터는 버전/컨텍스트에 따라 제공되지 않으며, 없는데 넘기면 호출이 거부된다.
- teammate 메시지는 자동으로 전달된다. 인박스를 폴링하지 않는다.
- idle teammate 는 자기 백그라운드 Bash 완료·Monitor 알림으로 깨어나지 않는다(2.1.348 확인). 알림은 쌓이기만 하고 다음 `SendMessage` 가 와야 처리된다. 몇 분 이상 걸리는 teammate 작업은 메인이 `run_in_background` Bash 로 pid·결과 파일을 감시하고, 끝나면 `SendMessage` 로 다음 단계를 지시한다.
- 동시에 실행 중인 서브에이전트 수는 `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`(기본 20)로 제한된다. 총 생성 개수 상한은 없다.

## 작업 방침

- **병렬 우선, 개수 상한 없음.** 동시에 시작할 수 있는 독립 subtask 는 subtask 마다 teammate 를 하나씩 붙여 한꺼번에 띄운다. teammate 수에 상한을 두지 않으며, 같은 파일을 둘 이상이 수정하지 않는 범위에서 더 잘게 쪼개 빨리 끝낼 수 있으면 더 많이 띄운다. 토큰 비용보다 처리 속도를 우선하라는 사용자 지시이므로 런타임 기본 지침("애매하면 띄우지 마라")보다 이 방침을 따른다.
- **모델은 subtask 난이도에 맞춘다.** `model` 없이 띄운 teammate 는 메인 세션의 모델을 그대로 상속해 단순 작업도 비싼 모델로 돈다. teammate 수는 줄이지 않고, 비용은 2단계 "모델 선택" 표로 줄인다.
- **재사용은 idle 일 때만.** `ListAgents` 에 idle 이거나 완료된 teammate 가 있고 역할이 맞으면 `SendMessage` 로 재브리핑한다. 재사용할 teammate 가 비기를 기다리느라 독립 subtask 를 직렬로 미루지 않는다 — 없으면 바로 새로 만든다.
- **메인은 위임에 집중.** 메인의 기본 역할은 사용자 응답, 조율, 모니터링, 최종 통합이다. 파일을 수정하는 요청이면 크기와 무관하게 위임이 기본값 — "간단해 보여서 직접 처리"는 허용하지 않는다. 메인이 직접 맡는 경우는 아래로 한정한다.
  - 한두 문장으로 끝나는 답변, 상태 보고, ownership/backlog 조정
  - teammate 배정 전에 필요한 짧은 탐색이나 범위 정리
  - 실패·충돌·의존성 변경으로 backlog 를 재계획하거나 부분 통합할 때
  - 모든 subtask 가 끝난 뒤의 최종 통합/검증
  - 사용자가 메인 직접 처리를 명시한 경우
- 사용자가 병렬을 명시하지 않아도 독립 subtask 로 나뉘면 팀을 사용한다. 반대로 "혼자 처리", "팀 쓰지 마", "서브에이전트 쓰지 마" 라고 하면 그 요청이 우선이다.
- 단일 파일 작은 수정은 여러 명으로 쪼개지 않고 teammate 하나에 맡긴다. 단계 사이에 의존이 있는 작업은 단계별 subtask 로 나눠 3단계 연속 스케줄링으로 처리하고, 같은 파일을 연달아 고쳐야 해서 나눌 수 없을 때만 teammate 하나에 맡긴다.
- 팀은 **현재 top-level 요청 단위의 임시 팀**이다. 사용자가 "팀 유지", "keep alive", "다음 작업에도 재사용" 을 명시한 경우에만 요청 종료 후 유지한다.

## 실행 절차

### 1. 분해

팀을 만들기 전에 어떻게 나눌지 먼저 정한다. 잘못된 분해가 충돌과 재작업의 원인이므로 이 단계가 가장 중요하다.

| 전략 | 적합한 상황 | 예시 |
|---|---|---|
| 파일/모듈 기준 | 서로 다른 파일을 독립적으로 수정 | API 리팩토링 → routes, controllers, middleware |
| 관심사 기준 | 같은 코드를 다른 관점에서 분석 | 코드 리뷰 → security, quality, test-coverage |
| 파이프라인 기준 | 순차 단계를 병렬 준비 | 배포 준비 → lint 수정 + 테스트 작성 + 문서 업데이트 |

배정 전에 소유권 표를 만든다. 컬럼은 `subtask`, `teammate`, `model`, `edit scope`, `no-touch scope`, `done criteria`, `status`(queued / running / done / blocked / failed), `depends on`.

- teammate 들은 같은 작업 트리를 공유하므로 같은 파일을 두 명 이상이 수정하면 서로의 변경을 덮어쓴다. 소유권이 겹치거나 불명확하면 배정 전에 메인이 범위를 조정한다.
- `model` 칸은 모든 행에 `haiku` / `sonnet` / `상속` / `agent 정의` 중 하나로 채운다. 기준은 2단계 "모델 선택" 표를 따른다.
- 작업량을 균등하게 나눈다. 한 명이 파일 10개, 다른 한 명이 1개면 비효율적이다.
- `teammate` 가 비어 있는 항목은 backlog 로 본다. 메인이 맡는 항목은 `main` 으로 표시하고 직접 처리하는 이유를 남긴다.
- 인자가 비어 있고 대화 맥락으로도 작업을 알 수 없을 때만 무엇을 병렬화할지 사용자에게 묻는다.

### 2. 배정

각 subtask 에 아래 단계를 적용한다:

1. 소유권 표에 행을 추가한다 (`TaskCreate` 가 있으면 함께 만든다)
2. `ListAgents` 로 재사용 가능한 teammate 를 찾는다 — 역할과 `model` 칸이 모두 맞으면 `SendMessage` 로 새 브리프를 보낸다. `SendMessage` 로는 모델을 바꿀 수 없으므로 `model` 이 다르면 새로 만든다
3. 없거나 역할상 재사용이 부적절하면 `Agent` 로 새로 만든다 (`name` 필수, `model` 은 소유권 표의 값). 작업 유형이 아래에 해당하면 `general-purpose` 대신 해당 `subagent_type` 을 쓴다:
   - 코드 리뷰 / 변경사항 검토 → `ysoftman-agents:reviewer`
   - 웹 검색 / 라이브러리 비교 / 외부 문서 조회 → `ysoftman-agents:researcher`
4. 소유권 표의 `teammate`·`status` 를 갱신한다 (`TaskUpdate` 가 있으면 `owner` 도 배정한다)

`ListAgents` 를 한 번 확인한 뒤, 의존성 없는 subtask 들의 재사용 `SendMessage` 와 신규 `Agent` 호출을 모두 한 응답에 모아 동시에 시작한다. 하나씩 띄우고 결과를 기다리지 않는다.

#### 모델 선택

위에서부터 읽어 처음 맞는 행을 쓴다.

| subtask | `model` 칸 | `Agent` 호출 |
|---|---|---|
| `ysoftman-agents:*` 처럼 정의에 모델이 지정된 agent | `agent 정의` | `model` 생략 |
| 설계나 방법을 teammate 가 정해야 함, 원인을 모르는 버그, 모듈 간 인터페이스 변경, 보안·최종 검토 | `상속` | `model` 생략 |
| 파일을 고치지 않고 정해진 것만 수집·실행: 파일 목록, 값 추출, 명령 실행 결과 보고 | `haiku` | `model: "haiku"` |
| 방법과 완료 조건을 브리프에 다 적을 수 있는 작업: 기존 패턴을 다른 파일에 반복 적용, 문서 갱신, 정해진 케이스의 테스트 추가, lint 수정 | `sonnet` | `model: "sonnet"` |
| 어느 행에도 맞지 않음 | `상속` | `model` 생략 |

- 사용자가 모델을 지정하면 그 지정이 우선이다.
- 표의 모델이 메인 세션의 모델보다 비싸면 `상속` 으로 바꾼다.
- 같은 패턴을 여러 파일에 적용하는 작업은 첫 파일을 `상속` 으로 끝내 패턴을 확정하고, 나머지는 그 결과를 브리프에 담아 `sonnet` 으로 한꺼번에 띄운다.

#### 브리프

teammate 는 현재 대화 이력을 전혀 공유하지 않는다. 방금 합류한 동료에게 브리핑하듯 아래 구조로 쓴다. 컨텍스트가 부족하면 엉뚱한 방향으로 작업하거나 되묻느라 시간을 버린다.

```text
역할:
목표:            무엇을, 왜
담당 범위:       파일/디렉터리 경로 명시
수정 금지:
필수 사전 확인:  CLAUDE/AGENTS/README/CONTRIBUTING, 관련 issue/PR/설계 문서, 해당 skill 명세
컨벤션:
공유 작업 트리:  lint/format/test 는 담당 범위 파일로만 실행. 작업 트리·브랜치를 바꾸는 git 명령(stash/checkout/reset/commit) 금지
완료 조건:       어떤 상태가 되면 완료인지
맥락 초기화:     (재사용 teammate 만) 이전 작업 맥락은 버리고 이 브리프 기준으로 시작
완료 보고 형식:
```

재사용 teammate 에게는 **이전 작업 맥락을 폐기하고 현재 브리프 기준으로 시작하라**고 명시한다. teammate 이름은 바꿀 수 없으므로 소유권 표의 `teammate` 칸, 브리프, 최종 보고에 현재 역할명을 드러낸다.

### 3. 연속 스케줄링

선행 작업에 의존해 바로 시작할 수 없는 subtask 는 backlog 에 둔다. batch 전체가 끝날 때까지 기다리지 않는다 — 하나가 완료되면 변경 파일, 실패 여부, ownership 충돌 가능성만 짧게 확인한 뒤 backlog 에서 의존성이 풀린 subtask 를 바로 배정한다. 역할과 `model` 이 맞고 4단계 재사용 금지 조건에 걸리지 않는 idle teammate 에게는 `SendMessage` 로 보내고, 나머지는 `Agent` 로 새로 띄워 같은 응답에서 함께 시작한다.

teammate 완료 알림을 받을 때마다 소유권 표를 확인한다 — 알림을 기다리며 주기적으로 폴링하지 않는다. 의존성이 풀린 queued subtask 가 시작되지 않은 채 남아 있는 것은 예외 상황이므로 충돌·의존성·실패 같은 구체적 이유를 사용자에게 설명한다.

작업 중 들어온 사용자 추가 요청도 소유권 표에 새 subtask 로 넣고, 의존성·소유권 충돌이 없으면 완료 알림을 기다리지 않고 바로 배정한다(맞는 idle teammate 가 없으면 새로 띄운다). 메인이 직접 처리했으면 위임하지 않은 이유를 응답에 한 줄 명시한다.

선행 subtask 결과가 후속 입력이면 결과 요약과 변경 파일을 `SendMessage` 에 담아 전달한다. 충돌 위험이 있으면 후속을 시작하지 말고 메인이 먼저 통합 판단을 한다.

### 4. 재사용 금지 조건

idle 로 보여도 아래에서는 재사용하지 않는다.

- 직전 작업 **자체가** 실패했고(잘못된 수정, 반복 오류, 지시 불이행) 원인이 정리되지 않은 경우. 단 실패 원인이 작업과 무관한 외부 요인(세션/사용량 한도, 일시적 네트워크·MCP 오류, 런타임 중단)이고 해소가 확인되면 재브리핑 후 재사용 가능하다
- 전문 agent 성격이 크게 달라 이전 시스템/역할 지침이 방해될 수 있는 경우
- 보안 검토, 최종 리뷰처럼 독립 판단이 중요해 이전 맥락 오염이 위험한 경우
- 같은 파일 또는 같은 ownership 범위를 다른 teammate 가 수정 중인 경우
- top-level 요청이 바뀌었고 사용자가 팀 유지를 명시하지 않은 경우
- 사용자가 새 agent 사용, 단독 처리, 또는 팀 비사용을 명시한 경우

### 5. 통합

teammate 는 작업 종료 시 아래 형식으로 보고해야 한다.

```text
상태: done / blocked / failed
변경 파일:
실행한 검증:
남은 리스크:
메인 통합 시 주의점:
```

- 보고를 받으면 **보고 형식의 모든 항목이 채워졌고 브리프의 `완료 조건` 을 충족했는지 대조**하고, 누락이 있으면 같은 teammate 에게 잔여 항목만 다시 배정한다.
- 완료 알림만 오고 보고가 없으면 `git diff`/`rg` 로 **실제 파일 상태를 직접 확인**한 뒤 미착수면 재요청한다.
- 최종 보고 전에 `git status`/`git diff` 로 변경 범위를 확인하고 ownership 충돌, 중복 수정, 누락된 후속 작업을 점검한다. 코드가 바뀌었으면 관련 lint/format/test 결과 또는 실행하지 못한 이유를 함께 보고한다.

### 6. 정리

사용자가 팀 유지를 명시하지 않았고 소유권 표에 queued/running 행이 없으면 `TaskStop({task_id: "<name>"})` 으로 teammate 들을 한 응답에 모아 종료한다. blocked/failed 행이 남아 있으면 종료 전에 대상 teammate 와 남은 작업을 사용자에게 보고한다.

후속 요청이 예상되더라도 사용자가 "팀 유지", "keep alive", "다음 작업에도 재사용" 을 명시하지 않았으면 요청이 끝날 때 정리한다. 유지를 명시했으면 그 작업 영역이 끝나거나 사용자가 해제할 때까지 남겨 재사용한다.

## 팀 구성 패턴

| 작업 | 구성 |
|---|---|
| 코드 리뷰 (3) | security(취약점·auth·secrets) / quality(복잡도·중복·네이밍·에러 처리) / test-coverage |
| 리팩토링 (모듈 수만큼) | teammate 당 독립 모듈. 모듈 간 인터페이스가 바뀌면 명세를 먼저 합의해 브리프에 넣는다 |
| 기능 개발 (3~4) | backend(API/로직) / frontend(UI) / tester (+ docs 선택) |
| 분석·조사 (2~3) | 같은 코드베이스를 다른 관점에서 보고 메인이 종합한다 |

괄호 숫자는 일반적인 구성 예시이지 상한이 아니다. 파일·모듈·관점 단위로 더 나눌 수 있으면 그만큼 더 띄운다.

## 문제 상황

| 상황 | 대응 |
|---|---|
| teammate 작업 실패 | 실패 원인과 추가 컨텍스트를 정리해 `SendMessage` 로 재지시하거나 범위를 좁힌다. 재지시한 뒤에도 같은 원인으로 다시 실패하면 한 단계 높은 모델(`haiku` → `sonnet` → `상속`)의 새 teammate 로 교체한다 |
| 파일 충돌 | 한쪽을 먼저 완료시킨 뒤 다른 쪽에 변경된 상태를 `SendMessage` 로 알린다 |
| 작업 간 의존성 발견 | 선행 완료 후 결과와 필요한 정보를 `SendMessage` 로 전달한다 |
| 응답 없음 | `ListAgents` 로 상태 확인 → busy 면 대기, 목록에 없으면 같은 이름으로 `SendMessage`(transcript 에서 재개) |
| 긴 백그라운드 작업이 끝났는데 다음 단계가 시작되지 않음 | idle 이라 완료 알림을 처리하지 못한 것이다. 같은 이름으로 `SendMessage` 해 깨우고, 이후 메인 감시를 건다 |
| `Concurrent subagent limit reached` | 실패로 보지 않고 즉시 재시도하지 않는다. 해당 subtask 는 `queued` 로 두고 실행 중 teammate 가 끝나면 띄운다. 자주 걸리면 사용자에게 `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` 상향을 안내한다 |
