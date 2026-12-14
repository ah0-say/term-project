import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FirebaseClient } from '../data/firebase'
import { roundRepository } from '../data/repositories'
import { AddExpenseCommand, CancelExpenseCommand, type CommandHistory } from '../domain/commands'
import { buildRoundTree, ExpenseGroup } from '../domain/expenseTree'
import type { RoundWithExpenses } from '../domain/repositories'
import { computeShares } from '../domain/strategies'
import { strategyFactory } from '../domain/strategyFactory'
import type { SplitType } from '../domain/types'

const SPLIT_LABEL: Record<SplitType, string> = {
  equal: '균등분할',
  custom: '직접입력',
}

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth } = FirebaseClient.getInstance()

// 베이스라인: 화면과 입력 검사를 이 컴포넌트에 모아 둔다. 저장은 RoundRepository가 한다.
// 지출 추가와 취소는 Command로 만들어 이력(CommandHistory)에 맡기고, 되돌리기는 이력이 한다.

export type MemberInfo = {
  uid: string
  displayName: string
}

type Props = {
  eid: string
  members: MemberInfo[]
  isOwner: boolean
  // 이벤트가 open일 때만 차수와 지출을 추가하거나 취소할 수 있다.
  editable: boolean
  // 수정할 수 없을 때 "정산이 시작되어…" 안내를 보일지. 완료된 이벤트는 상세 화면이 따로 안내한다.
  showLockedNotice?: boolean
  /** 이벤트의 Command 이력. 지출 추가와 취소를 쌓고 되돌린다. */
  history: CommandHistory
  /** 차수와 지출을 읽을 때마다 알린다. 정산 시작 영역이 시작 조건을 묻는 데 쓴다. */
  onRoundsLoaded: (rounds: RoundWithExpenses[]) => void
}

type Round = RoundWithExpenses

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

export default function RoundsSection({
  eid,
  members,
  isOwner,
  editable,
  showLockedNotice = true,
  history,
  onRoundsLoaded,
}: Props) {
  const myUid = auth.currentUser?.uid ?? ''
  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? '알 수 없음'

  const [rounds, setRounds] = useState<Round[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // 차수 추가 폼
  const [roundTitle, setRoundTitle] = useState('')
  // 기본은 멤버 전원 참여. 빠질 사람만 체크를 해제하므로 "빠진 사람" 목록을 들고 있는다.
  const [roundExcluded, setRoundExcluded] = useState<string[]>([])
  const roundParticipants = members.map((m) => m.uid).filter((u) => !roundExcluded.includes(u))
  const [roundError, setRoundError] = useState<string | null>(null)
  const [savingRound, setSavingRound] = useState(false)

  // 지출 추가 폼 (한 번에 한 차수만 연다)
  const [openRoundId, setOpenRoundId] = useState<string | null>(null)
  const [expTitle, setExpTitle] = useState('')
  const [expAmount, setExpAmount] = useState('')
  const [expPayer, setExpPayer] = useState('')
  // 폼에는 고른 분할 방식 값(splitType)만 둔다.
  const [splitType, setSplitType] = useState<SplitType>(strategyFactory.splitTypes[0])
  // [Pattern: Factory] Client: splitType으로 전략을 만들어 달라고 할 뿐, 어떤 클래스인지 모른다.
  // [Pattern: Strategy] Client: 만들어진 전략을 Context(computeShares)에 넘긴다.
  const splitStrategy = strategyFactory.createSplit(splitType)
  const [expCustom, setExpCustom] = useState<Record<string, string>>({})
  const [expError, setExpError] = useState<string | null>(null)
  const [savingExpense, setSavingExpense] = useState(false)

  const [actionError, setActionError] = useState<string | null>(null)
  // 되돌리기 버튼에 보일 이름. 이력은 화면 상태가 아니므로 바뀔 때마다 여기로 옮겨 다시 그린다.
  const [undoLabel, setUndoLabel] = useState<string | null>(history.nextUndoLabel)
  const [undoing, setUndoing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽고 쓴다. Firestore 경로와 쿼리는 모른다.
      const list = await roundRepository.listWithExpenses(eid)
      setRounds(list)
      onRoundsLoaded(list)
    } catch (err) {
      console.error(err)
      setLoadError('차수와 지출을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      setLoading(false)
    }
  }, [eid, onRoundsLoaded])

  useEffect(() => {
    void load()
  }, [load])

  function toggleRoundParticipant(uid: string) {
    setRoundExcluded((prev) =>
      prev.includes(uid) ? prev.filter((u) => u !== uid) : [...prev, uid],
    )
  }

  const allSelected = roundExcluded.length === 0
  function toggleAllParticipants() {
    setRoundExcluded(allSelected ? members.map((m) => m.uid) : [])
  }

  async function handleAddRound(e: FormEvent) {
    e.preventDefault()
    if (savingRound || !myUid) return
    const title = roundTitle.trim()
    if (!title) {
      setRoundError('차수 이름을 입력해 주세요. (예: 1차 점심)')
      return
    }
    if (title.length > 40) {
      setRoundError('차수 이름은 40자 이하로 입력해 주세요.')
      return
    }
    if (roundParticipants.length === 0) {
      setRoundError('참여자를 한 명 이상 선택해 주세요.')
      return
    }
    setSavingRound(true)
    setRoundError(null)
    try {
      // members 순서대로 정렬해 균등분할의 나머지 배분 순서를 안정적으로 만든다.
      const participantIds = members.map((m) => m.uid).filter((u) => roundParticipants.includes(u))
      const nextOrder = rounds.length === 0 ? 1 : Math.max(...rounds.map((r) => r.order)) + 1
      await roundRepository.addRound(eid, {
        title,
        order: nextOrder,
        participantIds,
        createdBy: myUid,
      })
      setRoundTitle('')
      setRoundExcluded([])
      await load()
    } catch (err) {
      console.error(err)
      setRoundError(
        errorCode(err) === 'permission-denied'
          ? '차수를 추가할 수 없습니다. 이미 정산이 시작되었거나 권한이 없습니다.'
          : '차수를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setSavingRound(false)
    }
  }

  function openExpenseForm(round: Round) {
    setOpenRoundId(round.id)
    setExpTitle('')
    setExpAmount('')
    setExpPayer(round.participantIds.includes(myUid) ? myUid : (round.participantIds[0] ?? ''))
    setSplitType(strategyFactory.splitTypes[0])
    setExpCustom({})
    setExpError(null)
  }

  async function handleAddExpense(e: FormEvent, round: Round) {
    e.preventDefault()
    if (savingExpense || !myUid) return

    const title = expTitle.trim()
    if (!title) {
      setExpError('지출 항목 이름을 입력해 주세요.')
      return
    }
    if (title.length > 40) {
      setExpError('지출 항목 이름은 40자 이하로 입력해 주세요.')
      return
    }
    const amount = Number(expAmount)
    if (expAmount.trim() === '' || !Number.isSafeInteger(amount) || amount < 1) {
      setExpError('금액은 1원 이상의 정수로 입력해 주세요.')
      return
    }
    if (!round.participantIds.includes(expPayer)) {
      setExpError('결제자는 이 차수의 참여자 중에서 선택해 주세요.')
      return
    }

    // 분할 방식이 무엇이든 같은 호출이다. 분할과 저장 전 검사는 전략과 Context가 맡는다.
    const result = computeShares(splitStrategy, amount, round.participantIds, expCustom)
    if (!result.ok) {
      setExpError(result.reason)
      return
    }
    const { shares } = result

    setSavingExpense(true)
    setExpError(null)
    try {
      // [Pattern: Command] Client: 지출 추가 Command를 만들어 Invoker에 맡긴다. Receiver(저장소)는 Command가 부른다.
      await history.run(
        new AddExpenseCommand(roundRepository, eid, round.id, {
          title,
          amount,
          payerId: expPayer,
          splitType,
          shares,
          createdBy: myUid,
        }),
      )
      setUndoLabel(history.nextUndoLabel)
      setOpenRoundId(null)
      await load()
    } catch (err) {
      console.error(err)
      setExpError(
        errorCode(err) === 'permission-denied'
          ? '지출을 추가할 수 없습니다. 이미 정산이 시작되었거나 권한이 없습니다.'
          : '지출을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setSavingExpense(false)
    }
  }

  async function handleCancelExpense(roundId: string, expense: { id: string; title: string }) {
    setActionError(null)
    try {
      // [Pattern: Command] Client: 지출 취소 Command를 만들어 Invoker에 맡긴다.
      await history.run(new CancelExpenseCommand(roundRepository, eid, roundId, expense.id, expense.title))
      setUndoLabel(history.nextUndoLabel)
      await load()
    } catch (err) {
      console.error(err)
      setActionError(
        errorCode(err) === 'permission-denied'
          ? '지출을 취소할 수 없습니다. 작성자나 방장만, 정산 시작 전에만 취소할 수 있습니다.'
          : '지출을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    }
  }

  // 마지막 지출 추가나 취소를 되돌린다. 실패하면 이력이 그대로라 다시 누를 수 있다.
  async function handleUndo() {
    if (undoing) return
    setUndoing(true)
    setActionError(null)
    try {
      // [Pattern: Command] Client: 무엇을 되돌릴지는 Invoker의 이력 스택이 안다.
      await history.undo()
      setUndoLabel(history.nextUndoLabel)
      await load()
    } catch (err) {
      console.error(err)
      setActionError(
        errorCode(err) === 'permission-denied'
          ? '되돌릴 수 없습니다. 이미 정산이 시작되었거나 권한이 없습니다.'
          : '되돌리지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setUndoing(false)
    }
  }

  // [Pattern: Composite] Client: 차수 묶음과, 그 차수 묶음들을 자식으로 가진 이벤트 묶음에 같은 total()을 묻는다.
  const roundTrees = new Map(rounds.map((round) => [round.id, buildRoundTree(round)]))
  const eventTree = new ExpenseGroup([...roundTrees.values()])

  return (
    <section>
      <h2>차수와 지출</h2>

      {loading ? (
        <p className="muted">불러오는 중…</p>
      ) : loadError ? (
        <>
          <p className="error" role="alert">
            {loadError}
          </p>
          <button type="button" className="secondary" onClick={() => void load()}>
            다시 시도
          </button>
        </>
      ) : (
        <>
          {rounds.length === 0 ? (
            <p className="muted">
              아직 차수가 없습니다.{' '}
              {editable ? '아래에서 첫 차수를 만들어 보세요.' : ''}
            </p>
          ) : (
            <p className="muted">이벤트 합계: {won(eventTree.total())} (취소한 지출 제외)</p>
          )}

          {actionError && (
            <p className="error" role="alert">
              {actionError}
            </p>
          )}

          {rounds.map((round) => (
            <div key={round.id} className="round-box">
              <h3>
                {round.title} <span className="muted">· {won(roundTrees.get(round.id)?.total() ?? 0)}</span>
              </h3>
              <p className="muted">
                참여자: {round.participantIds.map((u) => nameOf(u)).join(', ')}
              </p>

              {round.expenses.length === 0 ? (
                <p className="muted">지출이 없습니다.</p>
              ) : (
                <ul className="event-list">
                  {round.expenses.map((x) => (
                    <li key={x.id} className={x.status === 'cancelled' ? 'cancelled' : ''}>
                      <span className="struck">
                        {x.title} · {won(x.amount)}
                      </span>{' '}
                      · 결제 {nameOf(x.payerId)} · {x.splitType === 'equal' ? '균등' : '직접입력'}
                      {x.status === 'cancelled' && <span className="muted"> · 취소됨</span>}
                      {editable &&
                        x.status === 'active' &&
                        (x.createdBy === myUid || isOwner) && (
                          <button
                            type="button"
                            className="small"
                            onClick={() => void handleCancelExpense(round.id, x)}
                          >
                            취소
                          </button>
                        )}
                    </li>
                  ))}
                </ul>
              )}

              {editable &&
                (openRoundId === round.id ? (
                  <form onSubmit={(e) => void handleAddExpense(e, round)} noValidate>
                    <label>
                      항목 이름
                      <input
                        type="text"
                        value={expTitle}
                        onChange={(e) => setExpTitle(e.target.value)}
                        maxLength={40}
                        placeholder="예: 점심 식사"
                      />
                    </label>
                    <label>
                      금액(원)
                      <input
                        type="text"
                        inputMode="numeric"
                        value={expAmount}
                        onChange={(e) => setExpAmount(e.target.value)}
                        placeholder="예: 30000"
                      />
                    </label>
                    <label>
                      결제한 사람
                      <select value={expPayer} onChange={(e) => setExpPayer(e.target.value)}>
                        {round.participantIds.map((u) => (
                          <option key={u} value={u}>
                            {nameOf(u)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      분할 방식
                      <select
                        value={splitType}
                        onChange={(e) => setSplitType(e.target.value as SplitType)}
                      >
                        {strategyFactory.splitTypes.map((type) => (
                          <option key={type} value={type}>
                            {SPLIT_LABEL[type]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {splitStrategy.needsShareInputs &&
                      round.participantIds.map((u) => (
                        <label key={u}>
                          {nameOf(u)} 분담액(원)
                          <input
                            type="text"
                            inputMode="numeric"
                            value={expCustom[u] ?? ''}
                            onChange={(e) =>
                              setExpCustom((prev) => ({ ...prev, [u]: e.target.value }))
                            }
                          />
                        </label>
                      ))}
                    {expError && (
                      <p className="error" role="alert">
                        {expError}
                      </p>
                    )}
                    <button type="submit" disabled={savingExpense}>
                      {savingExpense ? '저장하는 중…' : '지출 추가'}
                    </button>
                    <button type="button" className="secondary" onClick={() => setOpenRoundId(null)}>
                      닫기
                    </button>
                  </form>
                ) : (
                  <button type="button" className="secondary" onClick={() => openExpenseForm(round)}>
                    + 지출 추가
                  </button>
                ))}
            </div>
          ))}

          {editable && undoLabel && (
            <div className="undo-row">
              <button
                type="button"
                className="secondary"
                disabled={undoing}
                onClick={() => void handleUndo()}
              >
                {undoing ? '되돌리는 중…' : `↶ 되돌리기: ${undoLabel}`}
              </button>
            </div>
          )}

          {editable ? (
            <form onSubmit={(e) => void handleAddRound(e)} noValidate className="round-box">
              <h3>새 차수</h3>
              <label>
                차수 이름
                <input
                  type="text"
                  value={roundTitle}
                  onChange={(e) => setRoundTitle(e.target.value)}
                  maxLength={40}
                  placeholder="예: 1차 점심"
                />
              </label>
              <fieldset>
                <legend>참여자</legend>
                <button type="button" className="link select-all" onClick={toggleAllParticipants}>
                  {allSelected ? '모두 해제' : '모두 선택'}
                </button>
                {members.map((m) => (
                  <label key={m.uid} className="check">
                    <input
                      type="checkbox"
                      checked={roundParticipants.includes(m.uid)}
                      onChange={() => toggleRoundParticipant(m.uid)}
                    />
                    {m.displayName}
                  </label>
                ))}
              </fieldset>
              {roundError && (
                <p className="error" role="alert">
                  {roundError}
                </p>
              )}
              <button type="submit" disabled={savingRound}>
                {savingRound ? '저장하는 중…' : '차수 추가'}
              </button>
            </form>
          ) : (
            showLockedNotice && <p className="muted">정산이 시작되어 차수와 지출을 수정할 수 없습니다.</p>
          )}
        </>
      )}
    </section>
  )
}