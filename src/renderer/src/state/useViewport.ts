import { useSyncExternalStore } from 'react'

function subscribe(cb: () => void): () => void {
  window.addEventListener('resize', cb)
  return () => window.removeEventListener('resize', cb)
}

// bool not width, avoids resize re-renders
export function useNarrow(max = 720): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth <= max
  )
}
