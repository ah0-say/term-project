import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { FirebaseClient } from '../data/firebase'
import { eventRepository, memberRepository } from '../data/repositories'
import { CommandHistory } from '../domain/commands'
import type { RoundWithExpenses } from '../domain/repositories'
import { eventStateOf } from '../domain/states'
import type { EventStatus, MemberInfo } from '../domain/types'
import { SnapshotStore } from '../store/store'
import { useStore } from '../store/useStore'
import RoundsSection from './RoundsSection'
import StartSettlementSection from './StartSettlementSection'
import TransferSection from './TransferSection'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth } = FirebaseClient.getInstance()

const STATUS_LABEL: Record<EventStatus, string> = {
  open: '진행 중',
  settling: '정산 중',
  settled: '완료',
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

function loadErrorMessage(err: unknown): string {
  // 비멤버는 Rules에서 읽기가 거절된다.
  return errorCode(err) === 'permission-denied'
    ? '이 이벤트에 접근할 권한이 없습니다. 초대 링크로 먼저 참여해 주세요.'
    : '이벤트를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
}

export default function EventDetailPage() {
  const { eid = '' } = useParams()

  // [Pattern:Observer] Observer: 이벤트 Store를 구독한다. 다른 멤버가 송금을 확인해 status가 바뀌어도 Store가 알려 다시 그린다.
  // [Pattern: Repository] Client: Store의 원본은 저장소 인터페이스의 watchById다. Firestore 경로는 모른다.
  // [Pattern: Command] Client: 이벤트마다 이력 스택 하나를 만들어 지출 화면과 송금 화면이 같은 Invoker를 쓰게 한다.
  // 이벤트가 바뀌면 Store와 함께 새로 만들어 이전 이벤트의 이력을 버린다.
  const { eventStore, commandHistory } = useMemo(
    () => ({
      eventStore: new SnapshotStore(eventRepository.watchById(eid)),
      commandHistory: new CommandHistory(),
    }),
    [eid],
  )
  const eventState = useStore(eventStore)

  const [members, setMembers] = useState<MemberInfo[]>([])
  // 차수 영역이 읽은 차수와 지출. 읽기 전에는 null이라 정산 시작 버튼을 막아 둔다.
  const [rounds, setRounds] = useState<RoundWithExpenses[] | null>(null)
  const [membersLoading, setMembersLoading] = useState(true)
  const [membersError, setMembersError] = useState<string | null>(null)
  const [copyMessage, setCopyMessage] = useState<string | null>(null)

  // 멤버 목록은 정산 중에 바뀌지 않으므로 실시간이 아니라 한 번 읽는다(변경 전과 같음).
  useEffect(() => {
    let cancelled = false
    setMembersLoading(true)
    setMembersError(null)
    memberRepository
      .listByEvent(eid)
      .then((list) => {
        if (!cancelled) setMembers(list)
      })
      .catch((err) => {
        if (cancelled) return
        console.error(err)
        setMembersError(loadErrorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setMembersLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [eid])

  useEffect(() => {
    if (eventState.status === 'error') console.error(eventState.error)
  }, [eventState])

  const event = eventState.status === 'ready' ? eventState.data : null
  const error =
    eventState.status === 'error'
      ? loadErrorMessage(eventState.error)
      : eventState.status === 'ready' && !eventState.data
        ? '이벤트를 찾을 수 없습니다.'
        : membersError
  const loading = eventState.status === 'loading' || membersLoading

  // HashRouter를 쓰므로 초대 링크는 #/join/... 형태다.
  const inviteLink = event
    ? `${window.location.origin}${window.location.pathname}#/join/${eid}?code=${event.inviteCode}`
    : ''

  // navigator.clipboard는 HTTPS나 localhost에서만 동작한다. JCloud 배포 주소는 http라서
  // 클립보드 API가 없으므로, 숨긴 입력칸을 선택해 execCommand('copy')로 복사하는 방식으로 한 번 더 시도한다.
  function copyWithSelection(text: string): boolean {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let copied = false
    try {
      copied = document.execCommand('copy')
    } catch {
      copied = false
    }
    document.body.removeChild(area)
    return copied
  }

  async function handleCopy() {
    try {
      if (!navigator.clipboard) throw new Error('클립보드 API 없음(http 주소)')
      await navigator.clipboard.writeText(inviteLink)
      setCopyMessage('초대 링크를 복사했습니다.')
    } catch {
      if (copyWithSelection(inviteLink)) {
        setCopyMessage('초대 링크를 복사했습니다.')
      } else {
        setCopyMessage('복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.')
      }
    }
  }

  if (loading) {
    return <p className="center-text">불러오는 중…</p>
  }

  if (error || !event) {
    return (
      <main className="card">
        <p className="error" role="alert">
          {error ?? '이벤트를 불러오지 못했습니다.'}
        </p>
        <Link to="/">이벤트 목록으로</Link>
      </main>
    )
  }

  const isOwner = event.ownerId === auth.currentUser?.uid
  // [Pattern: State] Client: status 문자열을 비교하지 않고, 현재 상태 객체에 무엇을 보여 줄지 묻는다.
  const state = eventStateOf(event.status)

  return (
    <main className="card wide">
      <Link to="/">← 이벤트 목록</Link>
      <h1>{event.name}</h1>
      <p>
        <span className={`badge badge-${event.status}`}>{STATUS_LABEL[event.status]}</span>
        <span className="muted"> · 내 역할: {isOwner ? '방장' : '멤버'}</span>
      </p>

      <section>
        <h2>멤버 {members.length}명</h2>
        <ul className="event-list">
          {members.map((m) => (
            <li key={m.uid}>
              {m.displayName}
              <span className="muted"> · {m.role === 'owner' ? '방장' : '멤버'}</span>
              {m.uid === auth.currentUser?.uid && <span className="muted"> · 나</span>}
            </li>
          ))}
        </ul>
      </section>

      {state.isEditable && (
        <section>
          <h2>초대 링크</h2>
          <input type="text" value={inviteLink} readOnly onFocus={(e) => e.target.select()} />
          <button type="button" className="secondary" onClick={handleCopy}>
            링크 복사
          </button>
          <p className="hint">이 링크를 받은 사람이 로그인한 뒤 "참여하기"를 누르면 멤버가 됩니다.</p>
          {copyMessage && <p className="muted">{copyMessage}</p>}
        </section>
      )}

      <RoundsSection
        eid={eid}
        members={members.map((m) => ({ uid: m.uid, displayName: m.displayName }))}
        isOwner={isOwner}
        editable={state.isEditable}
        showLockedNotice={!state.isArchived}
        history={commandHistory}
        onRoundsLoaded={setRounds}
      />

      {isOwner && state.canStartSettlement && (
        <StartSettlementSection eid={eid} rounds={rounds} memberCount={members.length} />
      )}

      {state.isArchived && (
        <p className="muted" role="status">
          정산이 끝난 이벤트입니다. 완료 보관함에 있으며 읽기만 할 수 있습니다.
        </p>
      )}

      {state.showsTransfers && auth.currentUser && (
        <TransferSection
          eid={eid}
          me={auth.currentUser.uid}
          members={members}
          readOnly={!state.acceptsTransferUpdates}
          history={commandHistory}
        />
      )}
    </main>
  )
}
