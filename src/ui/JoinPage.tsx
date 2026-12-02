import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { FirebaseClient } from '../data/firebase'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth, db } = FirebaseClient.getInstance()

// 베이스라인: 초대 링크(/join/{eid}?code=코드)로 이벤트에 참여한다.
// 비멤버는 이벤트를 읽을 수 없으므로 참여 전에는 이벤트 이름을 보여 주지 않는다.

type Phase = 'checking' | 'ready' | 'joining' | 'error'

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

export default function JoinPage() {
  const { eid = '' } = useParams()
  const [searchParams] = useSearchParams()
  const code = (searchParams.get('code') ?? '').trim()
  const navigate = useNavigate()

  const [phase, setPhase] = useState<Phase>('checking')
  const [error, setError] = useState<string | null>(null)

  // 이미 멤버면 바로 이벤트 화면으로 보낸다.
  useEffect(() => {
    const user = auth.currentUser
    if (!user || !eid || !code) {
      setError('초대 링크가 올바르지 않습니다. 링크를 다시 확인해 주세요.')
      setPhase('error')
      return
    }
    let cancelled = false
    getDoc(doc(db, 'events', eid, 'members', user.uid))
      .then((snap) => {
        if (cancelled) return
        if (snap.exists()) {
          navigate(`/events/${eid}`, { replace: true })
        } else {
          setPhase('ready')
        }
      })
      .catch((err) => {
        if (cancelled) return
        // 비멤버는 Rules에서 읽기가 거절되므로, 참여 가능한 상태로 본다.
        if (errorCode(err) === 'permission-denied') {
          setPhase('ready')
        } else {
          console.error(err)
          setError('네트워크 오류입니다. 잠시 후 다시 시도해 주세요.')
          setPhase('error')
        }
      })
    return () => {
      cancelled = true
    }
  }, [eid, code, navigate])

  async function handleJoin() {
    const user = auth.currentUser
    if (!user || phase === 'joining') return
    setPhase('joining')
    setError(null)
    try {
      await setDoc(doc(db, 'events', eid, 'members', user.uid), {
        uid: user.uid,
        displayName: user.displayName ?? '이름 없음',
        role: 'member',
        inviteCode: code,
        joinedAt: serverTimestamp(),
      })
      navigate(`/events/${eid}`, { replace: true })
    } catch (err) {
      console.error(err)
      if (errorCode(err) === 'permission-denied') {
        setError('초대 코드가 올바르지 않거나, 이미 정산이 시작된 이벤트입니다.')
      } else {
        setError('참여하지 못했습니다. 잠시 후 다시 시도해 주세요.')
      }
      setPhase('ready')
    }
  }

  if (phase === 'checking') {
    return <p className="center-text">초대 링크를 확인하는 중…</p>
  }

  return (
    <main className="card">
      <h1>이벤트 초대</h1>
      {phase === 'error' ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : (
        <>
          <p>초대받은 이벤트에 참여할까요?</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="button" onClick={handleJoin} disabled={phase === 'joining'}>
            {phase === 'joining' ? '참여하는 중…' : '참여하기'}
          </button>
        </>
      )}
      <p>
        <Link to="/">이벤트 목록으로</Link>
      </p>
    </main>
  )
}
