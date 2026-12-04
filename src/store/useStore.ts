import { useSyncExternalStore } from 'react'
import type { Subscribable } from './store'

// [Pattern:Observer] Observer 연결: 컴포넌트를 Store의 구독자로 등록한다. Store가 알리면 React가 다시 그린다.
export function useStore<T>(store: Subscribable<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
