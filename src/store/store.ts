// 화면 실시간 갱신용 Store. 화면(Observer)은 Store(Subject)를 구독하고, 데이터가 바뀌면 Store가 알린다(notify).
// Firestore onSnapshot은 Store 안에서만 연결한다(SPEC 6절 Observer).

// [Pattern:Observer] Observer: Store가 바뀐 상태를 넘겨 부르는 함수.
export type Listener<T> = (state: T) => void

// [Pattern:Observer] Subject 인터페이스: 구독(subscribe)과 현재 상태 읽기(getSnapshot).
// React의 useSyncExternalStore가 그대로 받을 수 있는 모양이다.
export interface Subscribable<T> {
  /** 구독을 등록하고, 구독을 끊는 함수를 돌려준다. */
  subscribe(listener: Listener<T>): () => void
  /** 마지막으로 알린 상태. 바뀌지 않았으면 같은 객체를 돌려준다. */
  getSnapshot(): T
}

/** 실시간 데이터의 상태. 처음 값이 오기 전에는 loading이다. */
export type StoreState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: unknown }

/**
 * 데이터 원본에 연결한다. 값이 오면 next, 실패하면 fail을 부르고, 연결을 끊는 함수를 돌려준다.
 * 앱에서는 저장소의 watch 메서드(Firestore onSnapshot)를 넘긴다.
 */
export type Connect<T> = (next: (data: T) => void, fail: (error: unknown) => void) => () => void

// [Pattern:Observer] ConcreteSubject: 구독자 목록을 들고, 원본에서 값이 오면 모든 구독자에게 알린다.
// 첫 구독자가 생기면 원본에 연결하고, 마지막 구독자가 떠나면 연결을 끊는다.
export class SnapshotStore<T> implements Subscribable<StoreState<T>> {
  private state: StoreState<T> = { status: 'loading' }
  private readonly listeners = new Set<Listener<StoreState<T>>>()
  private disconnect: (() => void) | null = null
  private readonly connect: Connect<T>

  constructor(connect: Connect<T>) {
    this.connect = connect
  }

  // useSyncExternalStore에 메서드를 그대로 넘기므로 화살표 함수로 this를 묶는다.
  getSnapshot = (): StoreState<T> => this.state

  subscribe = (listener: Listener<StoreState<T>>): (() => void) => {
    this.listeners.add(listener)
    if (this.disconnect === null) this.open()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.disconnect !== null) {
        this.disconnect()
        this.disconnect = null
        // 다시 구독하면 새로 연결하므로 처음 상태로 돌린다.
        this.state = { status: 'loading' }
      }
    }
  }

  /** 실패 뒤 원본에 다시 연결한다. 구독자는 그대로 두고 loading부터 다시 알린다. */
  retry = (): void => {
    if (this.listeners.size === 0) return
    this.disconnect?.()
    this.notify({ status: 'loading' })
    this.open()
  }

  private open(): void {
    this.disconnect = this.connect(
      (data) => this.notify({ status: 'ready', data }),
      (error) => this.notify({ status: 'error', error }),
    )
  }

  private notify(next: StoreState<T>): void {
    this.state = next
    for (const listener of [...this.listeners]) listener(next)
  }
}
