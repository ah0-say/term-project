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
