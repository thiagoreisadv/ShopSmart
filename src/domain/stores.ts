/** Mercados de compra dentro de uma lista: agrupamento, mover itens, compartilhar, exportar/importar. */
import type { ListData, ListMarket, ListProduct, ListStore } from './types'
import { categoryById, CATEGORIES } from './categories'
import { uid } from '@/lib/id'
import { formatBRL } from '@/lib/money'
import { compareMarkets } from './compare'

export const ANY_STORE = 'Qualquer mercado'

const pad = (n: number) => String(n).padStart(2, '0')
export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function isISODate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00'))
}
/** "sáb., 06/12/2026" */
export function formatPurchaseDate(iso: string): string {
  const d = new Date(iso + 'T12:00:00')
  const wd = d.toLocaleDateString('pt-BR', { weekday: 'short' })
  return `${wd}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
}

/** Garante os campos novos em listas antigas (idempotente; não altera o que já existe). */
export function normalizeList(d: ListData, createdAt?: number): ListData {
  const stores = Array.isArray(d.stores) ? d.stores.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string') : []
  const ids = new Set(stores.map((s) => s.id))
  const purchaseDate = isISODate(d.purchaseDate) ? d.purchaseDate : todayISO(createdAt ? new Date(createdAt) : new Date())
  const needsFix = d.products.some((p) => p.storeId && !ids.has(p.storeId))
  return {
    ...d,
    stores,
    purchaseDate,
    products: needsFix ? d.products.map((p) => (p.storeId && !ids.has(p.storeId) ? { ...p, storeId: undefined } : p)) : d.products,
  }
}

export function addStore(d: ListData, name: string): { data: ListData; id: string | null } {
  const n = name.trim()
  if (!n) return { data: d, id: null }
  const existing = (d.stores ?? []).find((s) => s.name.trim().toLowerCase() === n.toLowerCase())
  if (existing) return { data: d, id: existing.id }
  const id = uid('st-')
  return { data: { ...d, stores: [...(d.stores ?? []), { id, name: n }] }, id }
}
export function renameStore(d: ListData, id: string, name: string): ListData {
  const n = name.trim()
  if (!n) return d
  return { ...d, stores: (d.stores ?? []).map((s) => (s.id === id ? { ...s, name: n } : s)) }
}
/** Remove o mercado SEM apagar itens: eles voltam para "Qualquer mercado". */
export function removeStore(d: ListData, id: string): ListData {
  return { ...d, stores: (d.stores ?? []).filter((s) => s.id !== id), products: d.products.map((p) => (p.storeId === id ? { ...p, storeId: undefined } : p)) }
}
export function moveItem(d: ListData, itemId: string, storeId: string | null): ListData {
  return { ...d, products: d.products.map((p) => (p.id === itemId ? { ...p, storeId: storeId ?? undefined } : p)) }
}
export const storeName = (d: Pick<ListData, 'stores'>, id?: string): string => (id ? (d.stores ?? []).find((s) => s.id === id)?.name ?? ANY_STORE : ANY_STORE)

export interface StoreGroup {
  /** null = "Qualquer mercado" */
  store: ListStore | null
  key: string
  name: string
  items: ListProduct[]
  pending: ListProduct[]
  done: number
}

const catIndex = (id: string) => CATEGORIES.findIndex((c) => c.id === categoryById(id).id)

/** Itens pendentes por categoria (essenciais primeiro dentro da categoria). Ordem estável. */
export function sortByCategory(items: ListProduct[]): ListProduct[] {
  return items
    .map((p, i) => ({ p, i }))
    .sort((a, b) => catIndex(a.p.category) - catIndex(b.p.category) || Number(b.p.isEssential) - Number(a.p.isEssential) || a.i - b.i)
    .map((x) => x.p)
}

/**
 * Grupos por mercado, na ordem em que os mercados foram criados; "Qualquer mercado" por último.
 * Só aparecem grupos que têm itens (mercados vazios ficam no gerenciador).
 */
export function groupByStore(d: Pick<ListData, 'stores' | 'products'>): StoreGroup[] {
  const stores = d.stores ?? []
  const ids = new Set(stores.map((s) => s.id))
  const mk = (store: ListStore | null): StoreGroup => {
    const items = d.products.filter((p) => (store ? p.storeId === store.id : !p.storeId || !ids.has(p.storeId)))
    return { store, key: store?.id ?? '__any__', name: store?.name ?? ANY_STORE, items, pending: sortByCategory(items.filter((p) => !p.inCart)), done: items.filter((p) => p.inCart).length }
  }
  return [...stores.map(mk), mk(null)].filter((g) => g.items.length > 0)
}

/** Texto de compartilhamento, separado por mercado. */
export function shareText(name: string, d: ListData, opts: { withPrices?: boolean } = {}): string {
  let msg = `🛒 *${name} — ShopSmart* 🛒\n`
  if (isISODate(d.purchaseDate)) msg += `📅 Compra: ${formatPurchaseDate(d.purchaseDate)}\n`
  msg += '\n'
  if (d.notes?.trim()) msg += `📝 Recado: ${d.notes.trim().replace(/\n+/g, ' / ')}\n\n`
  const groups = groupByStore(d)
  if (!groups.length) msg += 'A lista está vazia.\n\n'
  const cmp = compareMarkets(d)
  const hasStores = (d.stores ?? []).length > 0
  for (const g of groups) {
    if (hasStores) msg += `🏬 *${g.name}* — faltam ${g.pending.length}\n`
    else msg += '*📝 Itens:*\n'
    for (const p of sortByCategory(g.items)) {
      msg += `- ${p.quantity}x ${p.name}`
      if (p.inCart) msg += ' ✅ (No Carrinho)'
      if (opts.withPrices && cmp.winner) {
        const pr = p.prices[cmp.winner.market.id]
        if (pr) msg += ` (R$ ${pr})`
      }
      msg += '\n'
    }
    msg += '\n'
  }
  if (cmp.results.some((r) => r.totalCents > 0)) {
    msg += '*💰 Resumo dos Valores:*\n'
    for (const r of cmp.results) msg += `${cmp.winner?.market.id === r.market.id ? '🏆 ' : '🏬 '}${r.market.name}: ${formatBRL(r.totalCents)}${r.complete ? '' : ' (faltam preços)'}\n`
  }
  return msg.trimEnd() + '\n'
}

/* ---------- exportar / importar uma lista ---------- */
export interface ListFileData {
  name: string
  markets: ListMarket[]
  products: ListProduct[]
  budget: string
  stores: ListStore[]
  purchaseDate: string
  notes?: string
}

/** Mesmo formato da v1 (`name`, `markets`, `products`, `budget`) + `stores`, `purchaseDate` e `storeId` por item. */
export function buildListExport(name: string, d: ListData): Record<string, unknown> {
  const n = normalizeList(d)
  return { name, markets: n.markets, products: n.products, budget: n.budget, stores: n.stores, purchaseDate: n.purchaseDate, ...(n.notes ? { notes: n.notes } : {}), exportedAt: new Date().toISOString() }
}

/** Valida/sanitiza um arquivo de lista (v1 ou atual). Nunca lança. */
export function sanitizeListFile(raw: Record<string, unknown>): ListFileData | null {
  if (!Array.isArray(raw.products) || !Array.isArray(raw.markets)) return null
  const stores: ListStore[] = []
  if (Array.isArray(raw.stores)) {
    for (const s of raw.stores as unknown[]) {
      const o = s as { id?: unknown; name?: unknown }
      if (o && typeof o.id === 'string' && typeof o.name === 'string' && o.name.trim() && !stores.some((x) => x.id === o.id)) stores.push({ id: o.id, name: o.name })
    }
  }
  const ids = new Set(stores.map((s) => s.id))
  const products = (raw.products as ListProduct[]).map((p) => ({ ...p, storeId: typeof p.storeId === 'string' && ids.has(p.storeId) ? p.storeId : undefined }))
  return {
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Lista importada',
    markets: raw.markets as ListMarket[],
    products,
    budget: raw.budget === undefined ? '0' : String(raw.budget),
    stores,
    purchaseDate: isISODate(raw.purchaseDate) ? raw.purchaseDate : todayISO(),
    ...(typeof raw.notes === 'string' && raw.notes.trim() ? { notes: raw.notes } : {}),
  }
}
