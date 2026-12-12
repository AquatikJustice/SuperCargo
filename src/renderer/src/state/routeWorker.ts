import { computeRoutePlan } from './route'
import { planMerge, probeMerge, type MergeAsk, type RouteArgs } from './merge'
import { gridPlan, toWire, type GridPlanInput } from './gridPlan'

export type { RouteArgs }
export type WorkerAsk =
  | { id: number; args: RouteArgs }
  | { id: number; merge: MergeAsk; ids: string[]; pick: boolean }
  | { id: number; grid: GridPlanInput }

addEventListener('message', (e: MessageEvent<WorkerAsk>) => {
  const ask = e.data
  try {
    if ('grid' in ask) postMessage({ id: ask.id, result: toWire(gridPlan(ask.grid)) })
    else if ('merge' in ask) postMessage({ id: ask.id, result: ask.pick ? planMerge(ask.merge, ask.ids) : probeMerge(ask.merge, ask.ids) })
    else postMessage({ id: ask.id, result: computeRoutePlan(...ask.args) })
  } catch (err) {
    postMessage({ id: ask.id, error: err instanceof Error ? err.message : String(err) })
  }
})
