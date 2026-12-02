import { useState } from 'react'
import { collection, doc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { planSettlement } from '../domain/startSettlementPlan'
import type { SettlementExpense, SettlementMode } from '../domain/types'
import { FirebaseClient } from '../data/firebase'

const { db } = FirebaseClient.getInstance()

// 베이스라인: 화면, 입력 검사, Firestore 요청을 이 컴포넌트에 모아 둔다.
// 정산 시작(SPEC 4절): events 갱신과 transfers 생성을 한 번의 writeBatch로 처리한다.

/** writeBatch는 한 번에 500건까지라서 events 1건을 포함해 여유를 두고 제한한다. */
const MAX_TRANSFERS = 400

const MODE_LABEL: Record<SettlementMode, string> = {
  pairwise: '기본 정산 (쌍별 상계)',
  reduced: '송금 횟수 줄이기 (근사)',
}

/** 화면에 그대로 보여 줄 수 있는 입력 오류. */
class InputError extends Error {}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

/** Firestore에서 읽은 지출은 타입이 보장되지 않으므로 계산 전에 검사한다. */
function toSettlementExpense(data: Record<string, unknown>): SettlementExpense {
  const { amount, payerId, shares, status } = data
  if (status !== 'active' && status !== 'cancelled') {
    throw new InputError('지출 상태가 올바르지 않은 데이터가 있어 정산을 시작할 수 없습니다.')
  }
  // 취소된 지출은 계산에서 제외되므로 모양만 맞으면 된다.
  const shareMap = (shares ?? {}) as Record<string, unknown>
  const values = Object.values(shareMap)
  if (
    typeof payerId !== 'string' ||
    !Number.isSafeInteger(amount) ||
    values.some((v) => !Number.isSafeInteger(v) || (v as number) < 0)
  ) {
    throw new InputError('금액 형식이 올바르지 않은 지출이 있어 정산을 시작할 수 없습니다.')
  }
  const sum = (values as number[]).reduce((a, b) => a + b, 0)
  if (status === 'active' && sum !== amount) {
    throw new InputError('분담 합계가 총액과 다른 지출이 있어 정산을 시작할 수 없습니다.')
  }
  return { amount: amount as number, payerId, shares: shareMap as Record<string, number>, status }
}

type Props = {
  eid: string
  /** 정산 시작이 저장된 뒤 호출한다. 부모가 이벤트를 다시 읽는다. */
  onStarted: () => void
}

export default function StartSettlementSection({ eid, onStarted }: Props) {
  const [confirming, setConfirming] = useState(false)
  const [mode, setMode] = useState<SettlementMode>('pairwise')
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleStart() {
    if (starting) return
    setStarting(true)
    setError(null)
    try {
      const roundSnap = await getDocs(collection(db, 'events', eid, 'rounds'))
      const expenseSnaps = await Promise.all(
        roundSnap.docs.map((round) => getDocs(collection(round.ref, 'expenses'))),
      )
      const expenses = expenseSnaps.flatMap((snap) => snap.docs.map((d) => toSettlementExpense(d.data())))
      const plan = planSettlement(expenses, mode)
      if (plan.transfers.length > MAX_TRANSFERS) {
        throw new InputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.')
      }

      const eventRef = doc(db, 'events', eid)
      const batch = writeBatch(db)
      if (plan.status === 'settled') {
        // 송금이 0건이면 transfers 없이 바로 완료한다(SPEC 4절 0건 직행).
        batch.update(eventRef, {
          status: 'settled',
          settlementMode: mode,
          pendingCount: 0,
          settledAt: serverTimestamp(),
        })
      } else {
        batch.update(eventRef, {
          status: 'settling',
          settlementMode: mode,
          pendingCount: plan.pendingCount,
        })
        for (const t of plan.transfers) {
          batch.set(doc(collection(eventRef, 'transfers')), {
            fromUid: t.fromUid,
            toUid: t.toUid,
            amount: t.amount,
            status: 'pending',
          })
        }
      }
      await batch.commit()
      setConfirming(false)
      onStarted()
    } catch (err) {
      console.error(err)
      if (err instanceof InputError) {
        setError(err.message)
      } else if (errorCode(err) === 'permission-denied') {
        // 방장이 아니거나, 이미 정산이 시작됐거나, 지출을 읽을 권한이 없을 때 거절된다.
        setError('정산을 시작할 수 없습니다. 방장만 진행 중인 이벤트에서 시작할 수 있습니다. 화면을 새로고침해 주세요.')
      } else {
        setError('정산을 시작하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setStarting(false)
    }
  }

  return (
    <section>
      <h2>정산</h2>
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)}>
          정산 시작
        </button>
      ) : (
        <div>
          <p>
            정산을 시작하면 더 이상 차수와 지출을 수정할 수 없고, 되돌릴 수 없습니다. 시작할까요?
          </p>
          <fieldset disabled={starting}>
            <legend>정산 방식</legend>
            {(Object.keys(MODE_LABEL) as SettlementMode[]).map((m) => (
              <label key={m}>
                <input
                  type="radio"
                  name="settlementMode"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                />{' '}
                {MODE_LABEL[m]}
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={() => void handleStart()} disabled={starting}>
            {starting ? '시작하는 중…' : '정산 시작 확인'}
          </button>{' '}
          <button type="button" className="link" onClick={() => setConfirming(false)} disabled={starting}>
            취소
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
