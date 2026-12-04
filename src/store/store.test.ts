import { describe, expect, it, vi } from 'vitest'
import { SnapshotStore, type Connect, type StoreState } from './store'

/** 원본(onSnapshot 대역): 연결 횟수와 끊은 횟수를 세고, 값과 실패를 밖에서 흘려보낸다. */
function fakeSource<T>() {
  const source = {
    connects: 0,
    disconnects: 0,
    next: (() => {}) as (data: T) => void,
    fail: (() => {}) as (error: unknown) => void,
  }
  const connect: Connect<T> = (next, fail) => {
    source.connects += 1
    source.next = next
    source.fail = fail
    return () => {
      source.disconnects += 1
    }
  }
  return { source, connect }
}

describe('SnapshotStore (Subject)', () => {
  it('구독 전에는 loading이고 원본에 연결하지 않는다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    expect(store.getSnapshot()).toEqual({ status: 'loading' })
    expect(source.connects).toBe(0)
  })

  it('첫 구독자가 생기면 한 번만 연결하고, 값이 오면 모든 구독자에게 알린다(notify)', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    const a = vi.fn()
    const b = vi.fn()
    store.subscribe(a)
    store.subscribe(b)
    expect(source.connects).toBe(1)

    source.next(42)
    expect(a).toHaveBeenCalledWith({ status: 'ready', data: 42 })
    expect(b).toHaveBeenCalledWith({ status: 'ready', data: 42 })
    expect(store.getSnapshot()).toEqual({ status: 'ready', data: 42 })

    source.next(43)
    expect(a).toHaveBeenCalledTimes(2)
    expect(a).toHaveBeenLastCalledWith({ status: 'ready', data: 43 })
  })

  it('바뀌지 않았으면 getSnapshot은 같은 객체를 돌려준다 (useSyncExternalStore 조건)', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    store.subscribe(() => {})
    source.next(1)
    const first = store.getSnapshot()
    expect(store.getSnapshot()).toBe(first)
    source.next(1)
    expect(store.getSnapshot()).not.toBe(first)
  })

  it('원본이 실패하면 error 상태를 알린다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    const listener = vi.fn()
    store.subscribe(listener)
    const error = Object.assign(new Error('denied'), { code: 'permission-denied' })
    source.fail(error)
    expect(listener).toHaveBeenCalledWith({ status: 'error', error })
  })

  it('구독을 끊은 구독자는 더 알림을 받지 않고, 마지막 구독자가 떠나면 원본 연결을 끊는다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    const a = vi.fn()
    const b = vi.fn()
    const offA = store.subscribe(a)
    const offB = store.subscribe(b)

    offA()
    source.next(1)
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
    expect(source.disconnects).toBe(0)

    offB()
    expect(source.disconnects).toBe(1)
    expect(store.getSnapshot()).toEqual({ status: 'loading' })
  })

  it('다시 구독하면 원본에 새로 연결한다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    store.subscribe(() => {})()
    store.subscribe(() => {})
    expect(source.connects).toBe(2)
  })

  it('retry는 구독자를 유지한 채 연결을 끊고 다시 연결하며 loading부터 알린다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    const seen: StoreState<number>['status'][] = []
    store.subscribe((s) => seen.push(s.status))
    source.fail(new Error('network'))

    store.retry()
    source.next(7)
    expect(source.disconnects).toBe(1)
    expect(source.connects).toBe(2)
    expect(seen).toEqual(['error', 'loading', 'ready'])
  })

  it('구독자가 없으면 retry는 아무것도 하지 않는다', () => {
    const { source, connect } = fakeSource<number>()
    new SnapshotStore(connect).retry()
    expect(source.connects).toBe(0)
  })

  it('알림을 받는 중에 구독을 끊어도 다른 구독자는 그 알림을 받는다', () => {
    const { source, connect } = fakeSource<number>()
    const store = new SnapshotStore(connect)
    const b = vi.fn()
    const offA = store.subscribe(() => offA())
    store.subscribe(b)
    source.next(1)
    expect(b).toHaveBeenCalledTimes(1)
  })
})
