import { computeRoutePlan } from './route'

export type RouteArgs = Parameters<typeof computeRoutePlan>

addEventListener('message', (e: MessageEvent<{ id: number; args: RouteArgs }>) => {
  const { id, args } = e.data
  try {
    postMessage({ id, plan: computeRoutePlan(...args) })
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
})
