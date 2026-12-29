# ysoftman-claude-skills

ysoftman 의 Claude Code 개인 skills, agents, mods.

## 구성

### `plugins/` — claude plugin 으로 설치하는 agents, mods

| plugin            | 내용                                                                 | 문서                                     |
| ----------------- | -------------------------------------------------------------------- | ---------------------------------------- |
| `ysoftman-agents` | 코드 리뷰(`reviewer`)와 기술 조사(`researcher`) agent                | [agents](plugins/ysoftman-agents/agents) |
| `rule-guard`      | 전역 `CLAUDE.md` 규칙을 어기는 도구 호출을 막는 mod                  | [README](plugins/rule-guard/README.md)   |
| `summary`         | 세션에서 지금 무슨 일이 일어나고 있는지 한 패널에 모아 보여 주는 mod | [README](plugins/summary/README.md)      |

`/summary theme <이름>` 테마 9종 예시

![summary 패널: mocha, tokyo, rosepine 테마](plugins/summary/images/themes-1.png)

![summary 패널: dracula, nord, kanagawa 테마](plugins/summary/images/themes-2.png)

![summary 패널: gruvbox, everforest, matrix 테마](plugins/summary/images/themes-3.png)

agents 카드 예시

![summary agents 카드](plugins/summary/images/agents.gif)

### `skills/` — skills CLI 로 설치하는 skills

| skill                      | 내용                                             |
| -------------------------- | ------------------------------------------------ |
| `artifact-design`          | 읽는 HTML 페이지(아티팩트, 리포트)의 디자인 규칙 |
| `commit`                   | lint/format 후 영어 메시지로 커밋                |
| `issue`                    | GitHub issue 생성                                |
| `jira`                     | Jira 이슈 검색, 상태 변경, 댓글                  |
| `jira-git-checkout-branch` | 진행 중인 Jira 이슈 이름으로 브랜치 생성         |
| `lint-formatting`          | 언어별 lint, format, 타입 검사 명령              |
| `mod-authoring`            | Claude Code mod 를 만들 때 쓰는 실전 가이드      |
| `pr`                       | GitHub PR 생성                                   |
| `review`                   | GitHub PR 리뷰                                   |
| `team`                     | 병렬 작업용 에이전트 팀 구성                     |

## 설치

```bash
# agents, mods
claude plugin marketplace add ysoftman/ysoftman-claude-skills
claude plugin install -s user ysoftman-agents@ysoftman-claude-skills
claude plugin install -s user rule-guard@ysoftman-claude-skills
claude plugin install -s user summary@ysoftman-claude-skills

# skills (사용시 /접두어: 를 사용하지 않고 바로 /스킬이름 으로 사용할 수 있다.)
# 같은 skill 을 plugin 으로도 설치하면 이름이 중복되므로 skill 은 skills CLI 로만 설치한다.
bunx skills add ysoftman/ysoftman-claude-skills --skill '*' -g -a claude-code -y
```
