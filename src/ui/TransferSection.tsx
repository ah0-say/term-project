import { useCallback, useEffect, useState } from 'react'
import {
  collection,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { applyTransferConfirmed } from '../domain/status'
import type { EventStatus, TransferStatus } from '../domain/types'
import { FirebaseClient } from '../data/firebase'

const { db } = FirebaseClient.getInstance()
// 베이스라인: 화면과 Firestore 요청을 이 컴포넌트에 모아 둔다.

type Transfer = {
  id: string
  fromUid: string
  toUid: string
  amount: number
  status: TransferStatus
}

type Props = {
  eid: string
  /** 로그인한 사용자 uid. */
  me: string
  members: { uid: string; displayName: string }[]
  /** 송금 확인으로 이벤트의 pendingCount나 status가 바뀐 뒤 호출한다. 부모가 이벤트를 다시 읽는다. */
  onEventChanged: () => void
  /** 완료(settled)된 이벤트는 읽기 전용이라 송금 완료와 받았어요 동작을 숨긴다. */
  readOnly?: boolean
}

const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = {
  pending: '송금 전',
  sent: '송금함 (받는 사람 확인 대기)',
  confirmed: '받음 확인 완료',
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

function formatWon(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

export default function TransferSection({ eid, me, members, onEventChanged, readOnly = false }: Props) {
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  // 저장 중인 송금 id와 저장 실패 메시지.
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // 기본은 내 항목만 보이고, 토글하면 이벤트 전체 정산표를 보여 준다.
  const [showAll, setShowAll] = useState(false)

  const loadTransfers = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const snap = await getDocs(collection(db, 'events', eid, 'transfers'))
      const list = snap.docs.map((d) => ({
        id: d.id,
        fromUid: String(d.data().fromUid ?? ''),
        toUid: String(d.data().toUid ?? ''),
        amount: Number(d.data().amount ?? 0),
        status: d.data().status as TransferStatus,
      }))
      // 표시 순서를 고정한다: (fromUid, toUid) 순.
      list.sort((a, b) => (a.fromUid + a.toUid < b.fromUid + b.toUid ? -1 : 1))
      setTransfers(list)
    } catch (err) {
      console.error(err)
      setLoadError(
        errorCode(err) === 'permission-denied'
          ? '송금 내역을 볼 권한이 없습니다. 이 이벤트의 멤버만 볼 수 있습니다.'
          : '송금 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void loadTransfers()
  }, [loadTransfers])

  // 보내는 사람: pending → sent. 되돌릴 수 없으므로 체크한 뒤에는 바꿀 수 없다.
  async function handleSent(t: Transfer) {
    if (busyId) return
    setBusyId(t.id)
    setActionError(null)
    try {
      await updateDoc(doc(db, 'events', eid, 'transfers', t.id), {
        status: 'sent',
        sentAt: serverTimestamp(),
      })
      await loadTransfers()
    } catch (err) {
      console.error(err)
      setActionError(
        errorCode(err) === 'permission-denied'
          ? '송금 완료로 바꿀 수 없습니다. 이미 처리됐거나 권한이 없습니다. 화면을 새로고침해 주세요.'
          : '송금 완료를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setBusyId(null)
    }
  }

  // 받는 사람: sent → confirmed (SPEC 4절). 같은 트랜잭션에서 events.pendingCount를 1 줄이고
  // lastConfirmedTransferId를 기록하며, 0이 되면 settled와 settledAt을 함께 쓴다.
  // 동시에 다른 송금이 확인돼도 트랜잭션이 읽은 값을 다시 확인하므로 건수가 어긋나지 않는다.
  async function handleConfirmed(t: Transfer) {
    if (busyId) return
    setBusyId(t.id)
    setActionError(null)
    try {
      const eventRef = doc(db, 'events', eid)
      const transferRef = doc(eventRef, 'transfers', t.id)
      await runTransaction(db, async (tx) => {
        const [eventSnap, transferSnap] = await Promise.all([tx.get(eventRef), tx.get(transferRef)])
        if (transferSnap.data()?.status !== 'sent') {
          throw new Error('NOT_SENT')
        }
        // increment 대신 읽은 값에서 1을 뺀 값을 직접 쓴다.
        const next = applyTransferConfirmed({
          status: eventSnap.data()?.status as EventStatus,
          pendingCount: Number(eventSnap.data()?.pendingCount),
        })
        tx.update(transferRef, { status: 'confirmed', confirmedAt: serverTimestamp() })
        tx.update(
          eventRef,
          next.status === 'settled'
            ? {
                pendingCount: next.pendingCount,
                status: 'settled',
                settledAt: serverTimestamp(),
                lastConfirmedTransferId: t.id,
              }
            : { pendingCount: next.pendingCount, lastConfirmedTransferId: t.id },
        )
      })
      await loadTransfers()
      onEventChanged()
    } catch (err) {
      console.error(err)
      if (err instanceof Error && err.message === 'NOT_SENT') {
        setActionError('아직 보낸 사람이 송금 완료를 표시하지 않았습니다. 화면을 새로고침해 주세요.')
        void loadTransfers()
      } else if (errorCode(err) === 'permission-denied') {
        setActionError('받았음을 표시할 수 없습니다. 이미 처리됐거나 권한이 없습니다. 화면을 새로고침해 주세요.')
      } else {
        setActionError('받았음을 저장하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setBusyId(null)
    }
  }

  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? '알 수 없음'

  if (loading) {
    return (
      <section>
        <h2>송금</h2>
        <p className="muted">송금 내역을 불러오는 중…</p>
      </section>
    )
  }

  if (loadError) {
    return (
      <section>
        <h2>송금</h2>
        <p className="error" role="alert">
          {loadError}
        </p>
        <button type="button" onClick={() => void loadTransfers()}>
          다시 시도
        </button>
      </section>
    )
  }

  const outgoing = transfers.filter((t) => t.fromUid === me)
  const incoming = transfers.filter((t) => t.toUid === me)

  return (
    <section>
      {actionError && (
        <p className="error" role="alert">
          {actionError}
        </p>
      )}
      <h2>내가 보낼 돈</h2>
      {outgoing.length === 0 ? (
        <p className="muted">보낼 송금 없음</p>
      ) : (
        <ul className="event-list">
          {outgoing.map((t) => (
            <li key={t.id}>
              {nameOf(t.toUid)}에게 <strong>{formatWon(t.amount)}</strong>
              <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              {!readOnly && t.status === 'pending' && (
                <label>
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={busyId !== null}
                    onChange={() => void handleSent(t)}
                  />{' '}
                  송금 완료 {busyId === t.id && '(저장 중…)'}
                  <span className="muted"> 체크하면 되돌릴 수 없습니다.</span>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>내가 받을 돈</h2>
      {incoming.length === 0 ? (
        <p className="muted">받을 송금 없음</p>
      ) : (
        <ul className="event-list">
          {incoming.map((t) => (
            <li key={t.id}>
              {nameOf(t.fromUid)}에게서 <strong>{formatWon(t.amount)}</strong>
              <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              {!readOnly && t.status === 'sent' && (
                <button type="button" disabled={busyId !== null} onClick={() => void handleConfirmed(t)}>
                  {busyId === t.id ? '저장 중…' : '받았어요'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>전체 정산표</h2>
      <button type="button" className="link" onClick={() => setShowAll((v) => !v)}>
        {showAll ? '전체 정산표 숨기기' : '전체 정산표 보기'}
      </button>
      {showAll &&
        (transfers.length === 0 ? (
          <p className="muted">송금 내역이 없습니다.</p>
        ) : (
          <ul className="event-list">
            {transfers.map((t) => (
              <li key={t.id}>
                {nameOf(t.fromUid)} → {nameOf(t.toUid)} <strong>{formatWon(t.amount)}</strong>
                <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}
