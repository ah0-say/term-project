import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  addDoc,
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { FirebaseClient } from '../data/firebase'
import { splitEqual, validateExpenseShares } from '../domain/split'
import type { ExpenseStatus, Shares } from '../domain/types'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth, db } = FirebaseClient.getInstance()

// 베이스라인: 화면, 입력 검사, Firestore 요청을 이 컴포넌트에 모아 둔다.
// Repository, Strategy, Command 리팩터링은 before-refactor 태그 이후에 진행한다.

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
}

type Expense = {
  id: string
  title: string
  amount: number
  payerId: string
  splitType: 'equal' | 'custom'
  shares: Shares
  status: ExpenseStatus
  createdBy: string
}

type Round = {
  id: string
  title: string
  order: number
  participantIds: string[]
  expenses: Expense[]
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

export default function RoundsSection({ eid, members, isOwner, editable }: Props) {
  const myUid = auth.currentUser?.uid ?? ''
  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? '알 수 없음'

  const [rounds, setRounds] = useState<Round[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // 차수 추가 폼
  const [roundTitle, setRoundTitle] = useState('')
  const [roundParticipants, setRoundParticipants] = useState<string[]>([])
  const [roundError, setRoundError] = useState<string | null>(null)
  const [savingRound, setSavingRound] = useState(false)

  // 지출 추가 폼 (한 번에 한 차수만 연다)
  const [openRoundId, setOpenRoundId] = useState<string | null>(null)
  const [expTitle, setExpTitle] = useState('')
  const [expAmount, setExpAmount] = useState('')
  const [expPayer, setExpPayer] = useState('')
  const [expSplitType, setExpSplitType] = useState<'equal' | 'custom'>('equal')
  const [expCustom, setExpCustom] = useState<Record<string, string>>({})
  const [expError, setExpError] = useState<string | null>(null)
  const [savingExpense, setSavingExpense] = useState(false)

  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const roundSnap = await getDocs(
        query(collection(db, 'events', eid, 'rounds'), orderBy('order')),
      )
      const list = await Promise.all(
        roundSnap.docs.map(async (r) => {
          const expSnap = await getDocs(
            query(collection(db, 'events', eid, 'rounds', r.id, 'expenses'), orderBy('createdAt')),
          )
          const data = r.data()
          const round: Round = {
            id: r.id,
            title: String(data.title ?? ''),
            order: Number(data.order ?? 0),
            participantIds: (data.participantIds ?? []) as string[],
            expenses: expSnap.docs.map((x) => {
              const e = x.data()
              return {
                id: x.id,
                title: String(e.title ?? ''),
                amount: Number(e.amount ?? 0),
                payerId: String(e.payerId ?? ''),
                splitType: e.splitType === 'custom' ? 'custom' : 'equal',
                shares: (e.shares ?? {}) as Shares,
                status: e.status === 'cancelled' ? 'cancelled' : 'active',
                createdBy: String(e.createdBy ?? ''),
              }
            }),
          }
          return round
        }),
      )
      setRounds(list)
    } catch (err) {
      console.error(err)
      setLoadError('차수와 지출을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void load()
  }, [load])

  function toggleRoundParticipant(uid: string) {
    setRoundParticipants((prev) =>
      prev.includes(uid) ? prev.filter((u) => u !== uid) : [...prev, uid],
    )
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
      await addDoc(collection(db, 'events', eid, 'rounds'), {
        title,
        order: nextOrder,
        participantIds,
        createdBy: myUid,
        createdAt: serverTimestamp(),
      })
      setRoundTitle('')
      setRoundParticipants([])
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
    setExpSplitType('equal')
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

    let shares: Shares
    try {
      if (expSplitType === 'equal') {
        shares = splitEqual(amount, round.participantIds)
      } else {
        shares = {}
        for (const uid of round.participantIds) {
          const raw = (expCustom[uid] ?? '').trim()
          shares[uid] = raw === '' ? 0 : Number(raw)
        }
      }
    } catch (err) {
      setExpError(err instanceof Error ? err.message : '분담액을 계산하지 못했습니다.')
      return
    }

    // 합계가 총액과 같은지는 Rules로 검사할 수 없으므로 저장 전에 도메인 함수로 막는다.
    const check = validateExpenseShares(amount, shares, round.participantIds)
    if (!check.ok) {
      setExpError(check.reason)
      return
    }

    setSavingExpense(true)
    setExpError(null)
    try {
      await addDoc(collection(db, 'events', eid, 'rounds', round.id, 'expenses'), {
        title,
        amount,
        payerId: expPayer,
        splitType: expSplitType,
        shares,
        status: 'active',
        createdBy: myUid,
        createdAt: serverTimestamp(),
      })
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

  async function handleCancelExpense(roundId: string, expenseId: string) {
    setActionError(null)
    try {
      await updateDoc(doc(db, 'events', eid, 'rounds', roundId, 'expenses', expenseId), {
        status: 'cancelled',
      })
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

  const activeTotal = (round: Round) =>
    round.expenses.filter((x) => x.status === 'active').reduce((sum, x) => sum + x.amount, 0)
  const eventTotal = rounds.reduce((sum, r) => sum + activeTotal(r), 0)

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
          <button type="button" onClick={() => void load()}>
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
            <p className="muted">이벤트 합계: {won(eventTotal)} (취소한 지출 제외)</p>
          )}

          {actionError && (
            <p className="error" role="alert">
              {actionError}
            </p>
          )}

          {rounds.map((round) => (
            <div key={round.id} className="round-box">
              <h3>
                {round.title} <span className="muted">· {won(activeTotal(round))}</span>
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
                      {x.title} · {won(x.amount)} · 결제 {nameOf(x.payerId)} ·{' '}
                      {x.splitType === 'equal' ? '균등' : '직접입력'}
                      {x.status === 'cancelled' && <span className="muted"> · 취소됨</span>}
                      {editable &&
                        x.status === 'active' &&
                        (x.createdBy === myUid || isOwner) && (
                          <button
                            type="button"
                            className="small"
                            onClick={() => void handleCancelExpense(round.id, x.id)}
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
                        value={expSplitType}
                        onChange={(e) => setExpSplitType(e.target.value as 'equal' | 'custom')}
                      >
                        <option value="equal">균등분할</option>
                        <option value="custom">직접입력</option>
                      </select>
                    </label>
                    {expSplitType === 'custom' &&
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
                    <button type="button" onClick={() => setOpenRoundId(null)}>
                      닫기
                    </button>
                  </form>
                ) : (
                  <button type="button" onClick={() => openExpenseForm(round)}>
                    지출 추가
                  </button>
                ))}
            </div>
          ))}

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
            <p className="muted">정산이 시작되어 차수와 지출을 수정할 수 없습니다.</p>
          )}
        </>
      )}
    </section>
  )
}