/** Utilidades de texto para o "Colar lista": normalização, distância de edição, plurais. */
export function strip(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}
/** minúsculas, sem acento, só letras/dígitos/espaço. */
export function norm(s: string): string {
  return strip(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
}
/** Singular grosseiro (laranjas→laranja, limões→limao, pães→pao) para comparar duplicados. */
export function singular(w: string): string {
  if (w.length <= 3) return w
  if (w.endsWith('oes') || w.endsWith('aes')) return w.slice(0, -3) + 'ao'
  if (w.endsWith('ns')) return w.slice(0, -2) + 'm'
  if (w.endsWith('res') || w.endsWith('zes') || w.endsWith('les')) return w.slice(0, -2)
  if (w.endsWith('s')) return w.slice(0, -1)
  return w
}
export const key = (s: string): string => norm(s).split(' ').map(singular).join(' ')

/** Formas plurais usuais, para que "laranjas" e "laranja" estejam no vocabulário. */
export function pluralForms(w: string): string[] {
  const out = [w]
  if (w.endsWith('ão')) out.push(w.slice(0, -2) + 'ões', w + 's', w.slice(0, -2) + 'ães')
  else if (/[rzl]$/.test(w)) out.push(w + 'es')
  else if (w.endsWith('m')) out.push(w.slice(0, -1) + 'ns')
  else if (!w.endsWith('s')) out.push(w + 's')
  return out
}

/** Distância de Damerau-Levenshtein com corte (retorna maxD+1 se passar). */
export function distance(a: string, b: string, maxD = 3): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > maxD) return maxD + 1
  const al = a.length
  const bl = b.length
  let prev2: number[] = []
  let prev: number[] = Array.from({ length: bl + 1 }, (_, j) => j)
  for (let i = 1; i <= al; i++) {
    const cur: number[] = [i]
    let rowMin = i
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1)
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > maxD) return maxD + 1
    prev2 = prev
    prev = cur
  }
  return prev[bl]
}

export const maxEdits = (len: number): number => (len <= 3 ? 0 : len <= 7 ? 1 : len <= 11 ? 2 : 3)

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
}
export function capFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}
