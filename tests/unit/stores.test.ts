import { describe, it, expect, beforeEach } from 'vitest'
import { addStore, groupByStore, moveItem, normalizeList, removeStore, renameStore, shareText, sortByCategory, buildListExport, sanitizeListFile, todayISO, formatPurchaseDate, isISODate } from '@/domain/stores'
import { compareMarkets } from '@/domain/compare'
import { parseBackup, importLegacyListFile } from '@/storage/backup'
import { runMigrations } from '@/storage/migrations'
import { kvGet, kvSet } from '@/storage/db'
import type { ListData, ListMeta, ListProduct } from '@/domain/types'
import { resetDb, seedV1 } from '../helpers/v1fixture'

const prod = (id: string, name: string, over: Partial<ListProduct> = {}): ListProduct => ({ id, name, quantity: 1, prices: {}, category: 'geral', isEssential: false, inCart: false, note: '', ...over })
const base = (): ListData => ({ markets: [{ id: 'm1', name: 'Atacadão', discountPercent: '' }, { id: 'm2', name: 'B', discountPercent: '' }], products: [], budget: '0', history: [] })

beforeEach(async () => {
  localStorage.clear()
  await resetDb()
})

describe('mercados de compra dentro da lista', () => {
  it('cria mercados, sem duplicar nomes (ignorando caixa)', () => {
    let d = normalizeList(base())
    const a = addStore(d, 'Panassi')
    d = a.data
    const b = addStore(d, ' panassi ')
    expect(b.id).toBe(a.id)
    expect(b.data.stores).toHaveLength(1)
    expect(addStore(d, '  ').id).toBeNull()
  })

  it('agrupa por mercado, "Qualquer mercado" por último, contando os que faltam', () => {
    let d = normalizeList(base())
    const p = addStore(d, 'Panassi'); d = p.data
    const s = addStore(d, 'Sakurada'); d = s.data
    d.products = [prod('1', 'Arroz', { storeId: p.id! }), prod('2', 'Feijão', { storeId: p.id!, inCart: true }), prod('3', 'Leite', { storeId: s.id! }), prod('4', 'Pão')]
    const g = groupByStore(d)
    expect(g.map((x) => x.name)).toEqual(['Panassi', 'Sakurada', 'Qualquer mercado'])
    expect(g[0].pending).toHaveLength(1)
    expect(g[0].done).toBe(1)
    expect(g[2].items.map((i) => i.name)).toEqual(['Pão'])
  })

  it('mercado sem itens não aparece nos grupos, mas continua existindo', () => {
    let d = normalizeList(base())
    d = addStore(d, 'Mix').data
    d.products = [prod('1', 'Pão')]
    expect(groupByStore(d).map((x) => x.name)).toEqual(['Qualquer mercado'])
    expect(d.stores).toHaveLength(1)
  })

  it('dentro do mercado mantém a ordem por categoria (essenciais primeiro)', () => {
    const items = [prod('1', 'Sabão', { category: 'limpeza' }), prod('2', 'Maçã', { category: 'hortifruti' }), prod('3', 'Arroz', { category: 'mercearia' }), prod('4', 'Feijão', { category: 'mercearia', isEssential: true })]
    expect(sortByCategory(items).map((i) => i.name)).toEqual(['Maçã', 'Feijão', 'Arroz', 'Sabão'])
  })

  it('mover item muda só o mercado (nada é apagado nem alterado)', () => {
    let d = normalizeList(base())
    const p = addStore(d, 'Panassi'); d = p.data
    const s = addStore(d, 'Sakurada'); d = s.data
    d.products = [prod('1', 'Arroz 5 kg', { storeId: p.id!, quantity: 3, note: 'tipo 1', prices: { m1: '24.90' } })]
    const moved = moveItem(d, '1', s.id!)
    expect(moved.products[0]).toMatchObject({ name: 'Arroz 5 kg', quantity: 3, note: 'tipo 1', prices: { m1: '24.90' }, storeId: s.id })
    expect(moveItem(moved, '1', null).products[0].storeId).toBeUndefined()
  })

  it('remover mercado NÃO apaga itens: voltam para "Qualquer mercado"', () => {
    let d = normalizeList(base())
    const p = addStore(d, 'Panassi'); d = p.data
    d.products = [prod('1', 'Arroz', { storeId: p.id! }), prod('2', 'Feijão', { storeId: p.id!, inCart: true })]
    const r = removeStore(d, p.id!)
    expect(r.stores).toHaveLength(0)
    expect(r.products).toHaveLength(2)
    expect(r.products.every((x) => !x.storeId)).toBe(true)
    expect(r.products[1].inCart).toBe(true)
  })

  it('renomear mercado mantém os itens vinculados', () => {
    let d = normalizeList(base())
    const p = addStore(d, 'Panassi'); d = p.data
    d.products = [prod('1', 'Arroz', { storeId: p.id! })]
    d = renameStore(d, p.id!, 'Panassi Centro')
    expect(groupByStore(d)[0].name).toBe('Panassi Centro')
    expect(renameStore(d, p.id!, '  ').stores![0].name).toBe('Panassi Centro')
  })

  it('NÃO interfere na comparação de preços entre mercados', () => {
    let d = normalizeList(base())
    const p = addStore(d, 'Panassi'); d = p.data
    d.products = [prod('1', 'Arroz', { prices: { m1: '10', m2: '12' }, quantity: 2 }), prod('2', 'Leite', { prices: { m1: '5', m2: '4' } })]
    const before = compareMarkets(d)
    const withStores = compareMarkets(moveItem(d, '1', p.id!))
    expect(withStores.winner?.market.id).toBe(before.winner?.market.id)
    expect(withStores.results.map((r) => r.totalCents)).toEqual(before.results.map((r) => r.totalCents))
  })
})

describe('data da compra', () => {
  it('hoje por padrão e formato legível', () => {
    expect(isISODate(todayISO())).toBe(true)
    expect(isISODate('2026-13-40')).toBe(false)
    expect(formatPurchaseDate('2026-12-06')).toMatch(/06\/12\/2026/)
  })
  it('normalizeList usa a data de criação da lista antiga e é idempotente', () => {
    const n = normalizeList(base(), new Date(2025, 2, 10, 12).getTime())
    expect(n.purchaseDate).toBe('2025-03-10')
    expect(normalizeList(n)).toEqual(n)
    expect(normalizeList({ ...n, purchaseDate: '2026-01-02' }).purchaseDate).toBe('2026-01-02')
  })
  it('normalizeList solta storeId órfão sem perder o item', () => {
    const n = normalizeList({ ...base(), products: [prod('1', 'X', { storeId: 'inexistente' })] })
    expect(n.products[0].storeId).toBeUndefined()
    expect(n.products).toHaveLength(1)
  })
})

describe('compartilhar', () => {
  it('texto separado por mercado, com data e itens comprados marcados', () => {
    let d = normalizeList({ ...base(), purchaseDate: '2026-12-06' })
    const p = addStore(d, 'Panassi'); d = p.data
    const s = addStore(d, 'Sakurada'); d = s.data
    d.products = [prod('1', 'Arroz 5 kg', { storeId: p.id!, quantity: 2 }), prod('2', 'Feijão', { storeId: p.id!, inCart: true }), prod('3', 'Leite', { storeId: s.id! }), prod('4', 'Pão')]
    const t = shareText('Compra do mês', d)
    expect(t).toContain('Compra: ')
    expect(t).toMatch(/06\/12\/2026/)
    expect(t).toContain('🏬 *Panassi* — faltam 1')
    expect(t).toContain('- 2x Arroz 5 kg')
    expect(t).toContain('- 1x Feijão ✅ (No Carrinho)')
    expect(t).toContain('🏬 *Sakurada* — faltam 1')
    expect(t).toContain('🏬 *Qualquer mercado* — faltam 1')
    expect(t.indexOf('Panassi')).toBeLessThan(t.indexOf('Sakurada'))
    expect(t.indexOf('Sakurada')).toBeLessThan(t.indexOf('Qualquer mercado'))
  })
  it('lista sem mercados mantém o formato simples de antes', () => {
    const d = normalizeList({ ...base(), products: [prod('1', 'Arroz')] })
    const t = shareText('Minha Lista', d)
    expect(t).toContain('*📝 Itens:*')
    expect(t).not.toContain('faltam')
  })
})

describe('exportar e importar', () => {
  it('ida e volta preserva mercado de cada item, mercados, data e orçamento', async () => {
    let d = normalizeList({ ...base(), budget: '350', purchaseDate: '2026-12-06' })
    const p = addStore(d, 'Panassi'); d = p.data
    d.products = [prod('1', 'Arroz', { storeId: p.id!, prices: { m1: '24.90' } }), prod('2', 'Pão')]
    const text = JSON.stringify(buildListExport('Compra do mês', d))
    const r = parseBackup(text)
    expect(r.ok).toBe(true)
    expect(r.legacyList).toMatchObject({ name: 'Compra do mês', budget: '350', purchaseDate: '2026-12-06' })
    expect(r.legacyList!.stores).toEqual([{ id: p.id, name: 'Panassi' }])
    expect(r.legacyList!.products[0].storeId).toBe(p.id)
    expect(r.legacyList!.products[1].storeId).toBeUndefined()
    const meta = await importLegacyListFile(r.legacyList!)
    const saved = (await kvGet<ListData>(`list:${meta.id}`))!
    expect(saved.stores).toEqual([{ id: p.id, name: 'Panassi' }])
    expect(saved.purchaseDate).toBe('2026-12-06')
    expect(saved.products[0]).toMatchObject({ storeId: p.id, prices: { m1: '24.90' } })
  })
  it('arquivo exportado pela v1/v2.x (sem mercados) continua importando', () => {
    const old = JSON.stringify({ name: 'Churrasco', markets: [{ id: 'm1', name: 'A', discountPercent: '' }], products: [prod('1', 'Carvão')], budget: '200', exportedAt: 'x' })
    const r = parseBackup(old)
    expect(r.ok).toBe(true)
    expect(r.legacyList!.stores).toEqual([])
    expect(isISODate(r.legacyList!.purchaseDate)).toBe(true)
  })
  it('storeId que não existe no arquivo é descartado (item preservado)', () => {
    const f = sanitizeListFile({ name: 'X', markets: [], products: [prod('1', 'A', { storeId: 'fantasma' })], stores: [{ id: 's1', name: 'Mix' }] })!
    expect(f.products[0].storeId).toBeUndefined()
    expect(f.products).toHaveLength(1)
  })
  it('arquivo inválido não quebra', () => {
    expect(sanitizeListFile({ products: 1 })).toBeNull()
    expect(parseBackup('{"products":[],"markets":"x"}').ok).toBe(false)
  })
})

describe('migração das listas existentes', () => {
  it('listas da v1 ganham data (da criação) e mercados vazios, sem perder itens, preços nem histórico', async () => {
    seedV1()
    await runMigrations(localStorage)
    const metas = (await kvGet<ListMeta[]>('listsMeta'))!
    const d = (await kvGet<ListData>('list:default'))!
    expect(d.stores).toEqual([])
    expect(d.purchaseDate).toBe(todayISO(new Date(metas[0].createdAt)))
    expect(d.products).toHaveLength(2)
    expect(d.products[0]).toMatchObject({ name: 'Arroz 5kg', prices: { m1: '24.90', m2: '26.50' } })
    expect(d.products[0].storeId).toBeUndefined()
    expect(d.markets[0]).toMatchObject({ name: 'Atacadão', discountPercent: '5' })
  })
  it('lista já criada na v2.1 (sem os campos) é atualizada de v2 → v3 sem perder dados', async () => {
    seedV1()
    await runMigrations(localStorage)
    // simula banco da v2.1: schema 2, lista sem os campos novos
    const old: ListData = { markets: base().markets, products: [prod('1', 'Item')], budget: '10', history: [] }
    await kvSet('list:default', old)
    await kvSet('meta', { schemaVersion: 2, applied: [] })
    const r = await runMigrations(localStorage)
    expect(r.ran).toEqual([3])
    const d = (await kvGet<ListData>('list:default'))!
    expect(d.products).toEqual(old.products)
    expect(d.stores).toEqual([])
    expect(isISODate(d.purchaseDate)).toBe(true)
  })
})
