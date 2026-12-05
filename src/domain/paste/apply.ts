import type { ListData, ListProduct } from '@/domain/types'
import { addStore } from '@/domain/stores'
import { uid } from '@/lib/id'
import { norm } from './text'

/** Item como ficou na prévia (já editado pelo usuário). */
export interface EditedItem {
  id: string
  name: string
  quantity: number
  note: string
  category: string
  /** nome do mercado escolhido; null = Qualquer mercado */
  storeName: string | null
  dupOf?: { kind: 'existing'; id: string } | { kind: 'paste'; itemId: string }
  dupAction?: 'merge' | 'skip' | 'keep'
  /** desmarcado na prévia = não entra (continua visível lá; nada some sem aviso) */
  include: boolean
}

export interface ApplyReport {
  data: ListData
  added: number
  merged: number
  skipped: number
  createdStores: string[]
  addedNotes: number
}

/**
 * Acrescenta à lista. Nunca apaga nem altera itens existentes (exceto somar quantidade quando o usuário escolheu "juntar").
 */
export function applyPaste(d: ListData, edited: EditedItem[], notes: string[]): ApplyReport {
  let data: ListData = { ...d, products: [...d.products], stores: [...(d.stores ?? [])] }
  const createdStores: string[] = []
  const storeId = (name: string | null): string | undefined => {
    if (!name) return undefined
    const found = data.stores!.find((s) => norm(s.name) === norm(name))
    if (found) return found.id
    const r = addStore(data, name)
    data = r.data
    createdStores.push(name)
    return r.id ?? undefined
  }
  const createdFor = new Map<string, string>() // id da prévia → id do produto criado
  let added = 0
  let merged = 0
  let skipped = 0
  for (const it of edited) {
    if (!it.include || !it.name.trim()) {
      skipped++
      continue
    }
    const action = it.dupOf ? it.dupAction ?? 'skip' : 'keep'
    if (it.dupOf && action === 'skip') {
      skipped++
      continue
    }
    if (it.dupOf && action === 'merge') {
      const targetId = it.dupOf.kind === 'existing' ? it.dupOf.id : createdFor.get(it.dupOf.itemId)
      const idx = data.products.findIndex((p) => p.id === targetId)
      if (idx >= 0) {
        const t = data.products[idx]
        const note = [t.note, it.note].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('; ')
        data.products[idx] = { ...t, quantity: t.quantity + Math.max(1, it.quantity), note }
        merged++
        createdFor.set(it.id, t.id)
        continue
      }
    }
    const prices: Record<string, string> = {}
    data.markets.forEach((m) => (prices[m.id] = ''))
    const p: ListProduct = {
      id: uid('lp'),
      name: it.name.trim(),
      quantity: Math.max(1, Math.round(it.quantity) || 1),
      prices,
      category: it.category || 'geral',
      isEssential: false,
      inCart: false,
      note: it.note.trim(),
      storeId: storeId(it.storeName),
    }
    data.products.unshift(p)
    createdFor.set(it.id, p.id)
    added++
  }
  // recados
  const clean = notes.map((n) => n.trim()).filter(Boolean)
  const existing = (data.notes ?? '').split('\n').map((n) => n.trim()).filter(Boolean)
  const fresh = clean.filter((n) => !existing.includes(n))
  if (fresh.length) data = { ...data, notes: [...existing, ...fresh].join('\n') }
  return { data, added, merged, skipped, createdStores, addedNotes: fresh.length }
}
