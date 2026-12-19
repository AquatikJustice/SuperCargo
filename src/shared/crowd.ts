import { boxCode, boxScu, parseBoxCode } from './box'
import type { CrowdVote, DeliveryObjective, HaulingContract } from './types'

const key = (o: DeliveryObjective): string => `${o.commodity.trim().toLowerCase()}|${o.scuAmount}`

// never once cargo is moving
export function fillCrowd(c: HaulingContract, pinned: Set<string>): HaulingContract {
  const answers = c.crowdBoxes
  // a hand-set max beats the crowd
  if (!answers || c.originalMaxBoxSize != null) return c
  let changed = false
  const objectives = c.objectives.map((o) => {
    if (o.originalBoxes || o.delivered || o.turnedInScu !== undefined || o.pickedUpAt?.length || pinned.has(o.id)) return o
    const code = answers[key(o)]
    const boxes = code ? parseBoxCode(code) : null
    if (!boxes || boxScu(boxes) !== o.scuAmount || code === boxCode(o.boxes)) return o
    const max = c.commodityBoxSizes?.[o.commodity.trim().toLowerCase()] ?? c.maxBoxSize
    if (c.boxSizeConfirmed && Math.max(...boxes.map((b) => b.scuSize)) > max) return o
    changed = true
    return { ...o, boxes }
  })
  return changed ? { ...c, objectives } : c
}

// vote = hand fix, same scu
export function voteLines(c: HaulingContract): CrowdVote['lines'] {
  return c.objectives
    .filter((o) => o.originalBoxes && boxScu(o.originalBoxes) === o.scuAmount && boxCode(o.boxes) !== boxCode(o.originalBoxes))
    .map((o) => ({
      commodity: o.commodity.trim().toLowerCase(),
      scu: o.scuAmount,
      boxes: boxCode(o.boxes),
      pickup: o.pickups?.join(' + ') || c.pickup,
      destination: o.destination
    }))
}
