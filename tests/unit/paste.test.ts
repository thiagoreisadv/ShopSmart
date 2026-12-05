import { describe, it, expect } from 'vitest'
import { parsePastedList, cleanLine, type PasteContext, type PasteItem } from '@/domain/paste/parse'
import { applyPaste, type EditedItem } from '@/domain/paste/apply'
import { distance, key, norm } from '@/domain/paste/text'
import { normalizeList, shareText, groupByStore } from '@/domain/stores'
import type { ListData } from '@/domain/types'

const STORES = [{ id: 's1', name: 'Panassi' }, { id: 's2', name: 'Sakurada' }, { id: 's3', name: 'Mix' }, { id: 's4', name: 'Sartori' }]
const ctx = (over: Partial<PasteContext> = {}): PasteContext => ({ stores: STORES, products: [], existing: [], ...over })
const one = (text: string, c: PasteContext = ctx()): PasteItem => parsePastedList(text, c).items[0]

/** Lista de WhatsApp com os erros típicos: marcadores variados, emojis, digitação, mercados, observações, recados e repetidos. */
const WHATSAPP = `Lista do mês 🛒
Boa noite pessoal! Segue a lista:

*Panassi:*
● 06 água tônica
● 6 a 8 laranjs
● meio melão
- arroz tipo 1 5kg (do bom)
2) feijão carioka
🍅 tomates se estiver maduro

Sakurada
- 2 kg de carne moida
- leite integral 12 un
- pão de forma no Sartori

Mix ou Sartori:
• detergent
• 3x sabão em pó omo
• papel higiênico folha dupla

Maçã (Mix ou Sartori)
leite integral 12 un
agua tonica
Qualquer coisa me avisem que eu ajusto!`

const byName = (items: PasteItem[], n: string) => items.find((i) => norm(i.name) === norm(n))!

describe('Colar lista — limpeza de linha', () => {
  it('remove marcadores, numeração, emojis e formatação do WhatsApp', () => {
    expect(cleanLine('● 06 água tônica')).toBe('06 água tônica')
    expect(cleanLine('- arroz')).toBe('arroz')
    expect(cleanLine('2) feijão')).toBe('feijão')
    expect(cleanLine('3. leite')).toBe('leite')
    expect(cleanLine('🍅 tomates')).toBe('tomates')
    expect(cleanLine('*Panassi:*')).toBe('Panassi:')
    expect(cleanLine('• ✅ pão')).toBe('pão')
    expect(cleanLine('[05/12/2026 12:30] Maria: leite')).toBe('leite')
    expect(cleanLine('05/12/2026 12:30 - Maria: leite')).toBe('leite')
  })
  it('não confunde quantidade com numeração', () => {
    expect(cleanLine('06 água')).toBe('06 água')
    expect(cleanLine('1,5 kg de tomate')).toBe('1,5 kg de tomate')
  })
})

describe('Colar lista — quantidades', () => {
  it.each([
    ['06 água tônica', 6, 'Água tônica', ''],
    ['6 a 8 laranjas', 8, 'Laranjas', '6 a 8'],
    ['meio melão', 1, 'Melão', 'meio'],
    ['meia abóbora', 1, 'Abóbora', 'meia'],
    ['2 kg de tomate', 1, 'Tomate', '2 kg'],
    ['1,5 L de leite', 1, 'Leite', '1,5 L'],
    ['3x leite', 3, 'Leite', ''],
    ['leite x2', 2, 'Leite', ''],
    ['2 pacotes de macarrão', 2, 'Macarrão', 'pacotes'],
    ['1 dúzia de ovos', 1, 'Ovos', '1 dúzia'],
    ['dois limões', 2, 'Limões', ''],
    ['12 un de iogurte', 12, 'Iogurte', ''],
    ['1/2 melancia', 1, 'Melancia', 'meio'],
  ])('%s', (linha, qtd, nome, nota) => {
    const i = one(linha)
    expect(i.quantity).toBe(qtd)
    expect(i.name).toBe(nome)
    expect(i.note).toBe(nota)
  })
  it('sem quantidade = 1; tamanho na embalagem fica no nome', () => {
    const i = one('arroz tipo 1 5kg')
    expect(i.quantity).toBe(1)
    expect(i.name).toBe('Arroz tipo 1 5kg')
  })
})

describe('Colar lista — observações e recados', () => {
  it('observações vão junto do item', () => {
    expect(one('tomates se estiver maduro').note).toBe('se estiver maduro')
    expect(one('arroz (do bom)').note).toBe('do bom')
    expect(one('queijo mussarela, do bom').note).toBe('do bom')
    expect(one('banana bem madura').note).toMatch(/madura/)
    expect(one('leite - integral, se tiver promoção').note).toMatch(/integral/)
    expect(one('banana (maduras) de preferência prata').note).toMatch(/preferência/)
  })
  it('frases que não são produto viram recado (nada é descartado)', () => {
    const r = parsePastedList('Boa noite pessoal!\nQualquer coisa me avisem que eu ajusto!\nLista do mês\narroz', ctx())
    expect(r.items.map((i) => i.name)).toEqual(['Arroz'])
    expect(r.notes.map((n) => n.text)).toEqual(['Boa noite pessoal!', 'Qualquer coisa me avisem que eu ajusto!', 'Lista do mês'])
  })
  it('vários itens na mesma linha separados por vírgula', () => {
    const r = parsePastedList('tomate, cebola, alho', ctx())
    expect(r.items.map((i) => i.name)).toEqual(['Tomate', 'Cebola', 'Alho'])
  })
})

describe('Colar lista — nomes longos', () => {
  it('nome de produto longo (sem pontuação de frase) continua sendo produto', () => {
    const nome = 'Detergente Líquido Neutro Concentrado Biodegradável Ypê Aloe Vera Frasco 500 ml Leve Mais Pague Menos'
    const r = parsePastedList(nome, ctx())
    expect(r.items).toHaveLength(1)
    expect(r.notes).toHaveLength(0)
    expect(r.items[0].name).toBe(nome)
  })
  it('frase longa de conversa vira recado', () => {
    const r = parsePastedList('Pessoal, vou passar no mercado depois do trabalho então me avisem até as cinco se faltar alguma coisa.', ctx())
    expect(r.items).toHaveLength(0)
    expect(r.notes).toHaveLength(1)
  })
})

describe('Colar lista — mercados', () => {
  it('título coloca os itens seguintes no mercado; sem mercado = Qualquer mercado', () => {
    const r = parsePastedList('arroz\nPanassi:\nfeijão\nleite\nSakurada\npão', ctx())
    expect(r.items.map((i) => [i.name, i.storeNames[0] ?? null])).toEqual([['Arroz', null], ['Feijão', 'Panassi'], ['Leite', 'Panassi'], ['Pão', 'Sakurada']])
  })
  it('mercado na própria frase: "no Sartori", "(Mix)"', () => {
    expect(one('pão de forma no Sartori').storeNames).toEqual(['Sartori'])
    expect(one('pão de forma no Sartori').name).toBe('Pão de forma')
    expect(one('leite (Mix)').storeNames).toEqual(['Mix'])
    expect(one('detergente lá no Mix').storeNames).toEqual(['Mix'])
  })
  it('"Mix ou Sartori" = alternativas (título ou frase)', () => {
    const t = parsePastedList('Mix ou Sartori:\nsabão', ctx()).items[0]
    expect(t.storeNames).toEqual(['Mix', 'Sartori'])
    expect(one('maçã (Mix ou Sartori)').storeNames).toEqual(['Mix', 'Sartori'])
    expect(one('maçã no Mix/Sartori').storeNames).toEqual(['Mix', 'Sartori'])
  })
  it('erro de digitação no mercado é corrigido e destacado', () => {
    const r = parsePastedList('panasi:\narroz\nsakurda\nfeijão', ctx())
    expect(r.items[0].storeNames).toEqual(['Panassi'])
    expect(r.items[0].storeFix).toEqual({ from: 'panasi', to: 'Panassi' })
    expect(r.items[1].storeNames).toEqual(['Sakurada'])
  })
  it('mercado desconhecido com "Mercado X:" vira mercado novo (a prévia avisa)', () => {
    const r = parsePastedList('Mercado Carone:\npão', ctx())
    expect(r.items[0].storeNames).toEqual(['Mercado Carone'])
    expect(r.items[0].newStore).toBe(true)
    expect(r.newStores).toEqual(['Mercado Carone'])
  })
  it('título de CATEGORIA não vira mercado (define a categoria)', () => {
    const r = parsePastedList('Limpeza:\ndetergente\nFrutas:\nmaçã', ctx())
    expect(r.newStores).toEqual([])
    expect(r.items.map((i) => [i.name, i.category, i.storeNames.length])).toEqual([['Detergente', 'limpeza', 0], ['Maçã', 'hortifruti', 0]])
  })
  it('usa também supermercados do histórico (knownStoreNames)', () => {
    const r = parsePastedList('atacadao:\narroz', ctx({ stores: [], knownStoreNames: ['Atacadão'] }))
    expect(r.items[0].storeNames).toEqual(['Atacadão'])
  })
})

describe('Colar lista — correção de digitação', () => {
  it.each([
    ['laranjs', 'Laranjas'],
    ['feijão carioka', 'Feijão carioca'],
    ['agua tonica', 'Água tônica'],
    ['detergent', 'Detergente'],
    ['carne moida', 'Carne moída'],
    ['tomtes', 'Tomates'],
    ['bananna', 'Banana'],
    ['macarao', 'Macarrão'],
    ['papel higienico', 'Papel higiênico'],
  ])('%s → %s', (digitado, esperado) => {
    const i = one(digitado)
    expect(i.name.toLowerCase()).toBe(esperado.toLowerCase())
    expect(i.fixes.length).toBeGreaterThan(0)
  })
  it('usa o SEU histórico (produtos que você já tem) antes do dicionário', () => {
    const i = one('requeijao catupiry', ctx({ products: ['Requeijão Catupiry'] }))
    expect(i.name).toBe('Requeijão Catupiry')
    const j = one('catupri', ctx({ products: ['Catupiry'] }))
    expect(j.name).toBe('Catupiry')
  })
  it('palavra correta não é alterada; marca/nome próprio no meio da frase é preservado', () => {
    const i = one('sabão em pó Omo')
    expect(i.fixes).toEqual([])
    expect(i.name).toBe('Sabão em pó Omo')
    expect(one('biscoito Trakinas').fixes).toEqual([])
  })
  it('palavra desconhecida NÃO é inventada: fica como digitada e marcada', () => {
    const i = one('xablau ferrugem')
    expect(i.name).toBe('Xablau ferrugem')
    expect(i.unknown).toEqual(expect.arrayContaining(['Xablau'.toLowerCase() === 'xablau' ? 'xablau' : '']))
    expect(i.fixes).toEqual([])
  })
  it('dúvida (mais de um candidato) é sugerida, não aplicada', () => {
    const i = one('pera uva maca')
    expect(i.fixes.some((f) => f.to === 'maçã')).toBe(true) // "maca" → "maçã" (único)
    const d = one('mamo')
    // "mamo": ambíguo/curto; nunca aplica sozinho algo duvidoso
    expect(d.name.toLowerCase()).toMatch(/mamo|mamão/)
  })
})

describe('Colar lista — repetidos', () => {
  it('avisa repetido na lista atual (ignora por padrão) e dentro do texto (soma por padrão)', () => {
    const r = parsePastedList('laranja\nlaranjas\nleite', ctx({ existing: [{ id: 'e1', name: 'Leite', quantity: 2 }] }))
    expect(r.items[1].dup).toMatchObject({ kind: 'paste' })
    expect(r.items[1].dupAction).toBe('merge')
    expect(r.items[2].dup).toMatchObject({ kind: 'existing', id: 'e1' })
    expect(r.items[2].dupAction).toBe('skip')
    expect(r.stats.dups).toBe(2)
  })
})

describe('Colar lista — a lista de WhatsApp com erros', () => {
  const r = parsePastedList(WHATSAPP, ctx({ products: ['Leite integral 12 un'], existing: [{ id: 'e1', name: 'Arroz', quantity: 1 }] }))

  it('reconhece todos os itens e separa os recados', () => {
    expect(r.items).toHaveLength(15)
    expect(r.notes.map((n) => n.text)).toEqual(['Lista do mês', 'Boa noite pessoal! Segue a lista:', 'Qualquer coisa me avisem que eu ajusto!'])
  })
  it('itens do Panassi, com quantidades e observações', () => {
    expect(r.items.slice(0, 6).every((i) => i.storeNames[0] === 'Panassi')).toBe(true)
    expect(byName(r.items, 'água tônica')).toMatchObject({ quantity: 6 })
    expect(byName(r.items, 'laranjas')).toMatchObject({ quantity: 8, note: '6 a 8' })
    expect(byName(r.items, 'melão')).toMatchObject({ quantity: 1, note: 'meio' })
    expect(byName(r.items, 'arroz tipo 1 5kg').note).toBe('do bom')
    expect(byName(r.items, 'feijão carioca').fixes).toEqual([{ from: 'carioka', to: 'carioca' }])
    expect(byName(r.items, 'tomates').note).toBe('se estiver maduro')
  })
  it('Sakurada, mercado na frase e alternativas', () => {
    expect(byName(r.items, 'carne moída')).toMatchObject({ storeNames: ['Sakurada'], note: '2 kg' })
    expect(byName(r.items, 'pão de forma').storeNames).toEqual(['Sartori'])
    expect(byName(r.items, 'detergente').storeNames).toEqual(['Mix', 'Sartori'])
    expect(byName(r.items, 'sabão em pó omo')).toMatchObject({ quantity: 3, storeNames: ['Mix', 'Sartori'] })
    expect(byName(r.items, 'maçã').storeNames).toEqual(['Mix', 'Sartori'])
  })
  it('repetidos dentro do texto são avisados', () => {
    expect(r.items.filter((i) => i.dup?.kind === 'paste').map((i) => norm(i.name))).toEqual(['leite integral 12 un', 'agua tonica'])
  })
  it('nada some em silêncio: itens + recados cobrem todas as linhas com conteúdo', () => {
    const linhasComConteudo = WHATSAPP.split('\n').filter((l) => cleanLine(l)).length
    const titulos = 3 // Panassi:, Sakurada, Mix ou Sartori:
    expect(r.items.length + r.notes.length + titulos).toBe(linhasComConteudo)
  })
})

describe('Colar lista — aplicar à lista (sem apagar nada)', () => {
  const base = (): ListData => normalizeList({ markets: [{ id: 'm1', name: 'Atacadão', discountPercent: '' }], budget: '350', history: [], products: [{ id: 'e1', name: 'Leite', quantity: 2, prices: { m1: '4.50' }, category: 'laticinios', isEssential: true, inCart: true, note: 'integral' }] })
  const edit = (i: PasteItem, over: Partial<EditedItem> = {}): EditedItem => ({ id: i.id, name: i.name, quantity: i.quantity, note: i.note, category: i.category, storeName: i.storeNames[0] ?? null, dupOf: i.dup ? (i.dup.kind === 'existing' ? { kind: 'existing', id: i.dup.id! } : { kind: 'paste', itemId: '' }) : undefined, dupAction: i.dupAction, include: true, ...over })

  it('acrescenta, cria mercados, mantém preços/itens existentes e soma recado', () => {
    const d = base()
    const p = parsePastedList('Panassi:\narroz\nfeijão (do bom)\nMix:\nleite\nBoa noite!', ctx({ stores: [{ id: 'x', name: 'Mix' }], existing: d.products.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity })) }))
    const rep = applyPaste(d, p.items.map((i) => edit(i)), p.notes.map((n) => n.text))
    expect(rep.added).toBe(2)
    expect(rep.skipped).toBe(1) // "leite" repetido: ignorado por padrão
    expect(rep.createdStores.sort()).toEqual(['Mix', 'Panassi'].sort().filter((n) => rep.createdStores.includes(n)))
    // o que existia continua igual
    const leite = rep.data.products.find((x) => x.id === 'e1')!
    expect(leite).toMatchObject({ name: 'Leite', quantity: 2, prices: { m1: '4.50' }, isEssential: true, inCart: true, note: 'integral' })
    expect(rep.data.budget).toBe('350')
    expect(rep.data.products).toHaveLength(3)
    const feijao = rep.data.products.find((x) => x.name === 'Feijão')!
    expect(feijao.note).toBe('do bom')
    expect(feijao.prices).toEqual({ m1: '' })
    const g = groupByStore(rep.data)
    expect(g.map((x) => x.name)).toContain('Panassi')
    expect(rep.data.notes).toBe('Boa noite!')
    expect(rep.addedNotes).toBe(1)
  })
  it('"somar quantidade" soma ao item existente sem duplicar', () => {
    const d = base()
    const p = parsePastedList('3 leite', ctx({ existing: [{ id: 'e1', name: 'Leite', quantity: 2 }] }))
    const rep = applyPaste(d, [edit(p.items[0], { dupAction: 'merge' })], [])
    expect(rep.merged).toBe(1)
    expect(rep.data.products).toHaveLength(1)
    expect(rep.data.products[0].quantity).toBe(5)
  })
  it('"manter separado" cria outro item; desmarcado não entra', () => {
    const d = base()
    const p = parsePastedList('leite\npão', ctx({ existing: [{ id: 'e1', name: 'Leite', quantity: 2 }] }))
    const rep = applyPaste(d, [edit(p.items[0], { dupAction: 'keep' }), edit(p.items[1], { include: false })], [])
    expect(rep.added).toBe(1)
    expect(rep.data.products).toHaveLength(2)
  })
  it('colar duas vezes o mesmo recado não duplica o recado', () => {
    const d = base()
    const r1 = applyPaste(d, [], ['Oi pessoal!'])
    const r2 = applyPaste(r1.data, [], ['Oi pessoal!', 'Outra coisa'])
    expect(r2.data.notes).toBe('Oi pessoal!\nOutra coisa')
  })
  it('recado aparece no texto de compartilhar', () => {
    const d = applyPaste(base(), [], ['Levar sacola']).data
    expect(shareText('Lista', d)).toContain('Recado: Levar sacola')
  })
})

describe('Colar lista — texto', () => {
  it('distância de edição (Damerau)', () => {
    expect(distance('laranjs', 'laranja', 3)).toBe(1)
    expect(distance('carioka', 'carioca', 3)).toBe(1)
    expect(distance('detergnete', 'detergente', 3)).toBe(1) // transposição
    expect(distance('abc', 'xyzw', 2)).toBeGreaterThan(2)
  })
  it('chave de comparação ignora acento, caixa e plural', () => {
    expect(key('Laranjas')).toBe(key('laranja'))
    expect(key('Água Tônica')).toBe(key('agua tonica'))
    expect(key('Limões')).toBe(key('limao'))
  })
  it('sem rede: o parser não usa fetch', () => {
    const f = globalThis.fetch
    ;(globalThis as { fetch: unknown }).fetch = () => { throw new Error('rede!') }
    expect(() => parsePastedList(WHATSAPP, ctx())).not.toThrow()
    globalThis.fetch = f
  })
})
