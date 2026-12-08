import type { OcrWord } from '@shared/types'

const overlapX = (a: OcrWord, b: OcrWord): number => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
const area = (w: OcrWord): number => (w.x1 - w.x0) * (w.y1 - w.y0)
const inside = (a: OcrWord, b: OcrWord): number =>
  Math.max(0, overlapX(a, b)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))

// lines in one column overlap a lot
const stacked = (a: OcrWord, b: OcrWord): boolean => overlapX(a, b) > 0.3 * Math.min(a.x1 - a.x0, b.x1 - b.x0)

// reorderColumns can't split three columns
export function layoutLines(all: OcrWord[]): string {
  // drop words re-boxed inside their own line, not lines under a blob
  const tall = (a: OcrWord, b: OcrWord): boolean => b.y1 - b.y0 > 1.5 * (a.y1 - a.y0)
  const words = all.filter(
    (a) => !all.some((b) => b !== a && area(b) > area(a) && !tall(a, b) && inside(a, b) > 0.8 * area(a))
  )
  if (!words.length) return ''
  const heights = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)
  const h = heights[Math.floor(heights.length / 2)]
  const sameY = (a: OcrWord, b: OcrWord): boolean => Math.abs(a.y0 + a.y1 - b.y0 - b.y1) < h

  const parent = words.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i]
      const b = words[j]
      const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1)
      if (gap < 3 * h && stacked(a, b)) parent[find(i)] = find(j)
    }
  }

  const columns = new Map<number, OcrWord[]>()
  words.forEach((w, i) => {
    const col = columns.get(find(i))
    if (col) col.push(w)
    else columns.set(find(i), [w])
  })
  const groups = [...columns.values()]
  const groupOf = new Map<OcrWord, OcrWord[]>()
  for (const g of groups) for (const w of g) groupOf.set(w, g)

  // right-aligned values go on their label's row
  for (const g of groups) {
    const pairs = g
      .map((w) => {
        const label = words
          .filter((v) => groupOf.get(v) !== g && v.x1 < w.x0 && sameY(v, w))
          .sort((a, b) => b.x1 - a.x1)[0]
        return { w, label }
      })
      .filter((p) => p.label)
    const ends = pairs.map((p) => p.w.x1)
    if (!pairs.length || pairs.length > 4 || Math.max(...ends) - Math.min(...ends) > 1.5 * h) continue
    for (const { w, label } of pairs) {
      const to = groupOf.get(label)!
      g.splice(g.indexOf(w), 1)
      to.push(w)
      groupOf.set(w, to)
    }
  }

  const left = (col: OcrWord[]): number => Math.min(...col.map((w) => w.x0))
  const lines: string[] = []
  for (const col of groups.filter((g) => g.length).sort((a, b) => left(a) - left(b))) {
    const rows: OcrWord[][] = []
    for (const w of [...col].sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
      const row = rows[rows.length - 1]
      if (row && sameY(w, row[0]) && !row.some((r) => stacked(r, w))) row.push(w)
      else rows.push([w])
    }
    for (const row of rows) lines.push(row.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' '))
  }
  return lines.join('\n')
}
