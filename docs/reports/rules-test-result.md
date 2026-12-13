# Firestore Rules 에뮬레이터 테스트 결과 (#17)

작성일: 2026-12-02 / 대상: `firestore.rules` (브랜치 `test/rules-emulator`) / 테스트: `tests/rules/*.test.ts` 65건

## 요약: 65/65 통과 (GitHub Actions)

| 항목 | 내용 |
|---|---|
| 실행 환경 | GitHub Actions `rules-emulator` job (ubuntu-latest, Node 22, Java 21 Temurin), Firebase 에뮬레이터(auth 9099, firestore 8080) |
| 실행 명령 | `npm run test:rules` |
| 대상 커밋 | `ebfedbc` (브랜치 `test/rules-emulator`, PR 이벤트) |
| run 링크 | https://github.com/ah0-say/term-project/actions/runs/46888422748 |
| job 링크 | https://github.com/ah0-say/term-project/actions/runs/46888422748/job/143485634889 |
| 실행 시각 | 2026-12-02 13:09 UTC |
| 결과 | **65/65 통과**, 실패 0건 |

## 추가: 로컬 실행 결과 (2026-12-13)

| 항목 | 내용 |
|---|---|
| 실행 환경 | Windows, Git Bash, Java 21 (Temurin), Firebase 에뮬레이터(auth 9099, firestore 8080) |
| 실행 명령 | `npm run test:rules` |
| 대상 커밋 | `9977b7d` (`ah0say`, 실행 당시 로컬 최신) |
| 실행 시각 | 2026-12-13 22:27 KST |
| 결과 | **5 files, 75/75 통과**, 실패 0건, 9.36s |

| 테스트 파일 | 건수 | 결과 |
|---|---|---|
| `outsider.test.ts` (비로그인, 비멤버) | 16 | 통과 |
| `member-owner.test.ts` (멤버, 방장) | 22 | 통과 |
| `transfers.test.ts` (송금 상태 전이) | 17 | 통과 |
| `settled.test.ts` (settled 읽기 전용) | 10 | 통과 |
| `repositories.test.ts` (Firestore 저장소 구현체 + Rules) | 10 | 통과 |

- 12/2 GitHub Actions 실행(65건) 이후 `repositories.test.ts` 10건이 추가되어 75건이 되었다. 추가된 10건도 로컬에서 통과했다.
- 실행 로그의 `PERMISSION_DENIED` 출력은 "거절"을 기대하는 케이스에서 Firestore SDK가 남기는 로그다. 해당 케이스들은 거절되었기 때문에 통과로 집계되었다.

### 실제로 실행해서 확인한 것

- GitHub Actions에서 에뮬레이터를 띄워 `tests/rules`의 65건을 실행했고 모두 통과했다. job과 `npm run test:rules` 단계의 결론이 success다.
- 따라서 아래 표의 예상 결과(허용/거절)와 에뮬레이터에 로드한 `firestore.rules`의 실제 판정이 65건 모두 일치한다.
- 실패한 케이스가 없어서 Rules 수정과 `docs/reports/bug-03-*.md`는 필요하지 않았다.

### 아직 확인하지 않은 것

- **로컬 실행.** 작성자 PC에 Java가 없어 로컬에서는 `npm run test:rules`가 에뮬레이터 시작 단계에서 실패한다(`Could not spawn java -version`). 로컬 결과는 없다.
- **실제 Firebase 프로젝트에 배포된 Rules와의 일치.** 이 테스트는 저장소의 `firestore.rules`를 에뮬레이터에 올려 검증한 것이다. 실제 프로젝트(`termproject-e4831`)에 배포된 Rules가 이 파일과 같은지는 확인하지 않았다. 배포 후 Firebase 콘솔의 Rules와 비교하거나 `firebase deploy --only firestore:rules`로 맞춰야 한다.
- **테스트하지 않은 규칙.** shares 합계 == amount처럼 Rules가 원래 검증하지 않는 항목은 테스트도 없다(아래 "한계와 참고").

## 준비 상태(공통)

`tests/rules/helpers.ts`의 `seedEvent`가 Rules를 끈 상태로 매 테스트 전에 데이터를 지우고 다시 만든다.

- 이벤트 `e1`: 방장 `owner`, 초대 코드 `CODE1234`, 아래 표의 상태(open, settling, settled)
- 멤버: `owner`(owner), `alice`(member), `bob`(member). 비멤버는 `mallory`
- 차수 `r1`: 참여자 owner, alice, bob
- 지출 `x1`: alice가 만든 30000원, 균등분할
- settling: `pendingCount` 2, 송금 `t1` alice→owner 10000 pending, `t2` bob→owner 5000 sent (마지막 확인 케이스는 `pendingCount` 1)
- settled: `pendingCount` 0, 송금 `t1` alice→owner confirmed

역할 문맥: 비로그인은 `unauthenticatedContext`, 나머지는 `authenticatedContext(uid)`.

## 결과표

실제 결과 열의 "통과"는 위 GitHub Actions run에서 예상 결과대로 판정됐다는 뜻이다.

### 비로그인과 비멤버 (`outsider.test.ts`)

| 준비 상태 | 수행 동작 | 예상 결과 | 실제 결과 |
|---|---|---|---|
| e1 open | [비로그인] 이벤트 읽기 | 거절 | 통과 |
| e1 open | [비로그인] 이벤트 생성 | 거절 | 통과 |
| e1 open | [비로그인] 차수 목록 읽기 | 거절 | 통과 |
| e1 open | [비로그인] 초대 코드로 가입 | 거절 | 통과 |
| e1 open | [비멤버] 이벤트 읽기 | 거절 | 통과 |
| e1 open | [비멤버] 멤버 목록 읽기 | 거절 | 통과 |
| e1 open | [비멤버] 차수 목록 읽기 | 거절 | 통과 |
| e1 open | [비멤버] 지출 목록 읽기 | 거절 | 통과 |
| e1 open | [비멤버] 송금 목록 읽기 | 거절 | 통과 |
| e1 open | [비멤버] 차수 생성 | 거절 | 통과 |
| e1 open | [비멤버] 지출 생성 | 거절 | 통과 |
| e1 open | [비멤버] 정산 시작 | 거절 | 통과 |
| e1 open | [비멤버] 올바른 초대 코드로 가입 | 허용 | 통과 |
| e1 open | [비멤버] 잘못된 초대 코드로 가입 | 거절 | 통과 |
| e1 open | [비멤버] 가입하면서 role owner 시도 | 거절 | 통과 |
| e1 open | [비멤버] 다른 사람 uid로 가입 | 거절 | 통과 |

### 멤버와 방장 (`member-owner.test.ts`)

| 준비 상태 | 수행 동작 | 예상 결과 | 실제 결과 |
|---|---|---|---|
| e1 open | [멤버] 이벤트 읽기 | 허용 | 통과 |
| e1 open | [멤버] 차수 생성 | 허용 | 통과 |
| e1 open | [멤버] 서버 시간으로 지출 생성 | 허용 | 통과 |
| e1 open | [멤버] shares 키가 차수 참여자가 아닌 지출 생성 | 거절 | 통과 |
| e1 open | [멤버] createdAt이 서버 시간이 아닌 지출 생성 | 거절 | 통과 |
| e1 open | [멤버] 본인 지출을 cancelled로 전환 | 허용 | 통과 |
| e1 open | [멤버] 다른 사람 지출 수정 | 거절 | 통과 |
| e1 open | [멤버] 지출 삭제 | 거절 | 통과 |
| e1 open | [멤버] 본인 displayName 수정 | 허용 | 통과 |
| e1 open | [멤버] 다른 멤버 displayName 수정 | 거절 | 통과 |
| e1 open | [멤버] 본인 role을 owner로 변경 | 거절 | 통과 |
| e1 open | [멤버] 다른 사람을 ownerId로 이벤트 생성 | 거절 | 통과 |
| e1 open | [멤버] 방장이 아닌 멤버의 정산 시작 | 거절 | 통과 |
| e1 open | [멤버] 0건 정산 직행(open→settled) | 거절 | 통과 |
| e1 open | [방장] 이벤트와 방장 멤버 문서를 한 batch로 생성 | 허용 | 통과 |
| e1 open | [방장] 다른 사람 지출 수정 | 허용 | 통과 |
| e1 open | [방장] 지출 삭제 | 거절 | 통과 |
| e1 open | [방장] 정산 시작 batch(events settling + transfers 생성) | 허용 | 통과 |
| e1 open | [방장] 정산 시작 없이 송금만 생성 | 거절 | 통과 |
| e1 open | [방장] 0건 정산 직행(open→settled) | 허용 (한계 근거) | 통과 |
| e1 open | [방장] transfers 생성이 포함된 batch에서 open→settled 직행 | 거절 | 통과 |
| e1 open | [방장] 이벤트 삭제 | 거절 | 통과 |

### 송금 상태 전이 (`transfers.test.ts`)

| 준비 상태 | 수행 동작 | 예상 결과 | 실제 결과 |
|---|---|---|---|
| e1 settling, t1 pending, t2 sent | [멤버] 송금 목록 읽기 | 허용 | 통과 |
| 〃 | [멤버] 본인이 보낼 송금(t1)을 sent로 변경 | 허용 | 통과 |
| 〃 | [멤버] 다른 사람이 보낼 송금(t1)을 sent로 변경 | 거절 | 통과 |
| 〃 | [멤버] sent로 바꾸면서 송금 금액 변경 | 거절 | 통과 |
| 〃 | [멤버] sent로 바꾸면서 받는 사람 변경 | 거절 | 통과 |
| 〃 | [방장] 송금 금액 변경 | 거절 | 통과 |
| 〃 | [멤버] 송금 직접 생성 | 거절 | 통과 |
| 〃 | [멤버] 송금 삭제 | 거절 | 통과 |
| 〃 | [방장] 받은 송금(t2) confirmed와 pendingCount 1 감소를 한 batch로 | 허용 | 통과 |
| 〃 | [멤버] 다른 사람 송금(t2) confirmed | 거절 | 통과 |
| 〃 | [방장] events 갱신 없이 송금만 confirmed | 거절 | 통과 |
| 〃 | [멤버] transfer 없이 pendingCount 줄이기 | 거절 | 통과 |
| 〃 | [방장] transfer 없이 pendingCount 줄이기 | 거절 | 통과 |
| 〃 | [방장] pendingCount를 2 줄이며 confirmed | 거절 | 통과 |
| 〃 | [방장] pending 송금(t1)을 sent 없이 바로 confirmed | 거절 | 통과 |
| e1 settling, pendingCount 1 | [방장] 마지막 송금 confirmed와 settled 전환 | 허용 | 통과 |
| e1 settling, pendingCount 1 | [방장] 마지막 송금 confirmed인데 settled로 바꾸지 않음 | 거절 | 통과 |

### settled 읽기 전용 (`settled.test.ts`)

| 준비 상태 | 수행 동작 | 예상 결과 | 실제 결과 |
|---|---|---|---|
| e1 settled, t1 confirmed | [멤버] settled 이벤트 읽기 | 허용 | 통과 |
| 〃 | [멤버] settled 이벤트에 차수 생성 | 거절 | 통과 |
| 〃 | [멤버] settled 이벤트의 본인 지출 수정 | 거절 | 통과 |
| 〃 | [방장] settled 이벤트의 지출 취소 | 거절 | 통과 |
| 〃 | [멤버] settled 이벤트의 본인 displayName 수정 | 거절 | 통과 |
| 〃 | [방장] settled 이벤트를 open으로 되돌리기 | 거절 | 통과 |
| 〃 | [방장] settled 이벤트를 settling으로 되돌리기 | 거절 | 통과 |
| 〃 | [방장] settled 이벤트 이름 수정 | 거절 | 통과 |
| 〃 | [멤버] settled 이벤트의 confirmed 송금 상태 변경 | 거절 | 통과 |
| 〃 | [비멤버] settled 이벤트에 올바른 초대 코드로 가입 | 거절 | 통과 |

## SPEC 7절 대응

| SPEC 7절 케이스 | 테스트 |
|---|---|
| 비로그인, 비멤버, 멤버, 방장의 허용과 거절 | 위 표 전체 |
| 가입하면서 role owner 시도 | [비멤버] 가입하면서 role owner 시도 |
| 송금 금액 변경 시도 | [멤버] sent로 바꾸면서 송금 금액 변경, [방장] 송금 금액 변경 |
| 다른 사람 송금 confirmed 시도 | [멤버] 다른 사람 송금 confirmed |
| transfer 없이 pendingCount 줄이기 | [멤버]/[방장] transfer 없이 pendingCount 줄이기 |
| settled 이후 쓰기 | settled 읽기 전용 표 |
| 방장의 0건 정산 직행 허용 (한계 근거) | [방장] 0건 정산 직행 |
| 비방장의 직행 거절 | [멤버] 0건 정산 직행 |
| transfers 생성이 포함된 batch에서 open→settled 직행 거절 | [방장] transfers 생성이 포함된 batch에서 직행 |

## 한계와 참고

- **비로그인 "허용" 케이스는 없다.** Rules가 비로그인에게 허용하는 동작이 하나도 없어서 거절만 확인한다.
- **방장의 0건 직행 허용은 한계의 근거다.** 송금이 필요한 이벤트에서도 방장이 transfers 없이 settled로 바꾸는 것을 Rules가 막지 못한다(SPEC 5절 한계).
- **auth 에뮬레이터(9099)는 테스트에 쓰지 않는다.** `test:rules`가 띄우기는 하지만, Rules 테스트는 `authenticatedContext`의 가짜 토큰을 쓴다.
- **shares 합계 == amount는 Rules로 검증하지 않는다(기존 한계).** 그래서 테스트도 없다.
