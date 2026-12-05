/**
 * "Colar lista": transforma texto copiado do WhatsApp em itens, mercados, observações e recados.
 * 100% local (sem rede). Nunca descarta nada em silêncio: o que não é produto vira recado; dúvidas são sinalizadas.
 */
import { guessCategory } from '@/domain/categories'
import { CATEGORY_HEADINGS, DICTIONARY, STOPWORDS, TITLE_WORDS } from './dictionary'
import { capFirst, distance, key, maxEdits, norm, pluralForms, strip, titleCase } from './text'

export interface PasteContext {
  /** mercados de compra da lista atual */
  stores: { id: string; name: string }[]
  /** outros nomes de mercado conhecidos (supermercados cadastrados, histórico) */
  knownStoreNames?: string[]
  /** nomes de produtos conhecidos (catálogo, itens da lista, frequentes) */
  products?: string[]
  /** itens que já estão na lista */
  existing?: { id: string; name: string; quantity: number }[]
}

export interface Fix {
  from: string
  to: string
}
export interface PasteItem {
  /** identificador estável na prévia */
  id: string
  /** linha original (já sem data/hora do WhatsApp) */
  raw: string
  name: string
  quantity: number
  note: string
  category: string
  /** mercados candidatos (1 = definido; 2+ = alternativas "Mix ou Sartori"); vazio = Qualquer mercado */
  storeNames: string[]
  /** correções aplicadas automaticamente (destacadas na prévia) */
  fixes: Fix[]
  /** sugestões em dúvida (NÃO aplicadas) */
  doubts: Fix[]
  /** palavras sem correspondência (mantidas como digitadas) */
  unknown: string[]
  storeFix?: Fix
  /** repetido */
  dup?: { kind: 'existing' | 'paste'; name: string; id?: string; index?: number }
  /** ação padrão para repetidos */
  dupAction?: 'merge' | 'skip' | 'keep'
  /** mercado citado que ainda não existe na lista */
  newStore?: boolean
  /** quem leu o item */
  source?: 'gemini' | 'local'
  /** não consegui ligar o item ao texto colado (ou a correção parece trocar marca): fica desmarcado por padrão */
  suspect?: string
  /** dúvida levantada pelo Gemini */
  aiDoubt?: string
}
export interface PasteNote {
  text: string
  raw: string
}
export interface PasteResult {
  items: PasteItem[]
  notes: PasteNote[]
  newStores: string[]
  /** quem leu o texto */
  engine: 'gemini' | 'local'
  /** por que o leitor simples foi usado no lugar do Gemini (quando for o caso) */
  notice?: string
  stats: { lines: number; items: number; fixed: number; doubts: number; dups: number; unknown: number }
}

/* ------------------------------------------------------------------ vocabulário */
interface Vocab {
  forms: Map<string, string> // norm → forma canônica (minúscula, com acento)
  norms: string[]
  /** formas que vieram do seu histórico (mais confiáveis que o dicionário) */
  user: Set<string>
}
export function buildVocab(userPhrases: string[]): Vocab {
  const forms = new Map<string, string>()
  const user = new Set<string>()
  const addWord = (w: string, override: boolean) => {
    const base = w.toLowerCase().trim()
    if (base.length < 3 || STOPWORDS.has(base) || /\d/.test(base)) return
    for (const f of pluralForms(base)) {
      const n = strip(f)
      if (override || !forms.has(n)) forms.set(n, f)
      if (override) user.add(n)
    }
  }
  for (const phrase of DICTIONARY) for (const w of phrase.split(/[\s-]+/)) addWord(w, false)
  for (const phrase of userPhrases) for (const w of phrase.split(/[\s-]+/)) addWord(w.replace(/[^\p{L}]/gu, ''), true)
  return { forms, norms: [...forms.keys()], user }
}

type TokenResult = { kind: 'ok'; word: string } | { kind: 'fix'; word: string } | { kind: 'doubt'; word: string; suggestion: string } | { kind: 'unknown'; word: string }

function checkToken(tok: string, vocab: Vocab, isFirst: boolean): TokenResult {
  const letters = tok.replace(/[^\p{L}]/gu, '')
  if (letters.length < 4 || /\d/.test(tok)) return { kind: 'ok', word: tok }
  const n = strip(letters.toLowerCase())
  const exact = vocab.forms.get(n)
  if (exact) {
    // só restaura acentos quando a palavra estava toda em minúsculas e sem acento
    const same = strip(exact) === n && exact !== letters.toLowerCase()
    return same && letters === letters.toLowerCase() ? { kind: 'fix', word: exact } : { kind: 'ok', word: tok }
  }
  // marca/nome próprio no meio da frase (iniciais maiúsculas): não mexe
  if (!isFirst && /^\p{Lu}/u.test(letters)) return { kind: 'ok', word: tok }
  const md = maxEdits(n.length + 1)
  let best = md + 1
  let cands: string[] = []
  for (const f of vocab.norms) {
    if (Math.abs(f.length - n.length) > md) continue
    const d = distance(n, f, md)
    if (d > md) continue
    if (d < best) {
      best = d
      cands = [f]
    } else if (d === best) cands.push(f)
  }
  if (!cands.length) return { kind: 'unknown', word: tok }
  const canon = [...new Set(cands.map((c) => vocab.forms.get(c)!))]
  const sameFirst = cands.filter((c) => c[0] === n[0])
  const pool = sameFirst.length ? sameFirst : cands
  const unique = new Set(pool.map((c) => strip(singularLite(c)))).size === 1
  // se o usuário digitou plural, prefere a forma plural do candidato
  const wantsPlural = n.endsWith('s')
  const ordered = [...pool].sort((a, b) => Number(b.endsWith('s') === wantsPlural) - Number(a.endsWith('s') === wantsPlural))
  const pick = vocab.forms.get(ordered[0])!
  if (unique && (best <= 1 || (best === 2 && (n.length >= 9 || vocab.user.has(ordered[0]))))) return { kind: 'fix', word: matchCase(pick, letters) }
  return { kind: 'doubt', word: tok, suggestion: matchCase(canon.length === 1 ? canon[0] : pick, letters) }
}
const singularLite = (s: string) => (s.endsWith('s') ? s.slice(0, -1) : s)
function matchCase(canon: string, orig: string): string {
  return /^\p{Lu}/u.test(orig) && orig === orig.toUpperCase() && orig.length > 1 ? canon.toUpperCase() : canon
}

/** Corrige o nome (frase inteira contra o histórico; depois palavra por palavra contra histórico + dicionário). */
function correctName(name: string, vocab: Vocab, userProducts: string[]): { name: string; fixes: Fix[]; doubts: Fix[]; unknown: string[] } {
  const fixes: Fix[] = []
  const doubts: Fix[] = []
  const unknown: string[] = []
  const nn = norm(name)
  // frase inteira parecida com um produto que você já usa
  if (nn.length >= 5) {
    let best: { p: string; d: number } | null = null
    for (const p of userProducts) {
      const pn = norm(p)
      if (pn === nn) return { name: p, fixes, doubts, unknown } // mesmo produto: adota a grafia salva
      const md = Math.min(2, Math.floor(nn.length / 4))
      if (md < 1) continue
      const d = distance(nn, pn, md)
      if (d <= md && (!best || d < best.d)) best = { p, d }
    }
    if (best) return { name: best.p, fixes: [{ from: name, to: best.p }], doubts, unknown }
  }
  const toks = name.split(/(\s+)/)
  let first = true
  const out = toks.map((t) => {
    if (/^\s+$/.test(t) || !t) return t
    const core = t.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '')
    if (!core || STOPWORDS.has(core.toLowerCase())) {
      first = false
      return t
    }
    const r = checkToken(core, vocab, first)
    first = false
    if (r.kind === 'fix' && r.word !== core) {
      fixes.push({ from: core, to: r.word })
      return t.replace(core, r.word)
    }
    if (r.kind === 'doubt') doubts.push({ from: core, to: r.suggestion })
    if (r.kind === 'unknown') unknown.push(core)
    return t
  })
  return { name: out.join(''), fixes, doubts, unknown }
}

/* ------------------------------------------------------------------ mercados */
interface StoreHit {
  name: string
  fixed?: string // texto original, quando houve correção
}
export function makeStoreResolver(ctx: PasteContext) {
  const names = [...new Set([...ctx.stores.map((s) => s.name), ...(ctx.knownStoreNames ?? [])].map((s) => s.trim()).filter(Boolean))]
  const clean = (s: string) => norm(s).replace(/^(supermercados?|mercado|mercadinho|atacado|atacadista|hiper|loja)\s+/, '')
  return (part: string): StoreHit | null => {
    const p = clean(part)
    if (p.length < 3) return null
    for (const n of names) if (clean(n) === p || norm(n) === p) return { name: n }
    for (const n of names) {
      const c = clean(n)
      const md = Math.min(2, maxEdits(Math.min(c.length, p.length)))
      if (md >= 1 && distance(p, c, md) <= md) return { name: n, fixed: part.trim() }
    }
    return null
  }
}
export function resolveAlt(part: string, resolve: (s: string) => StoreHit | null): StoreHit[] | null {
  const parts = part.split(/\s+ou\s+|\s*\/\s*|\s*,\s*|\s+e\/ou\s+/i).map((s) => s.trim()).filter(Boolean)
  if (!parts.length || parts.length > 4) return null
  const hits: StoreHit[] = []
  for (const p of parts) {
    const h = resolve(p)
    if (!h) return null
    if (!hits.some((x) => x.name === h.name)) hits.push(h)
  }
  return hits
}

/* ------------------------------------------------------------------ limpeza de linha */
const WA_PREFIX = /^\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*(?:[-–]\s*)?[^:]{1,40}:\s*/
const WA_PREFIX2 = /^\[\d{1,2}:\d{2}(?::\d{2})?,?\s*\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\]\s*[^:]{1,40}:\s*/

export function cleanLine(line: string): string {
  let t = line.replace(WA_PREFIX2, '').replace(WA_PREFIX, '')
  t = t.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3|\u200B|\u200E|\u200F/gu, '')
  t = t.replace(/[*~]/g, '').replace(/(^|\s)_+|_+(?=\s|$)/g, '$1')
  t = t.replace(/^[\s•●·▪▫◦■□▶►→>✓✔☐☑\-–—+]+/, '')
  t = t.replace(/^\d{1,3}\s*[.)]\s+(?=\D)/, '') // numeração "1." / "2)"
  return t.replace(/\s+/g, ' ').trim()
}

/** palavras que também são produtos: só viram título de categoria com ":" */
const AMBIGUOUS_HEADINGS = new Set(['carne', 'carnes', 'frango', 'peixe', 'pao', 'paes', 'pet', 'feira', 'secos', 'bebe', 'outros'])

const NOTE_TAIL = /\s*(?:[-–—]\s+)?\b(se (?:estiver|tiver|houver|der|n[aã]o tiver|for|puder)\b.*|do bom|bem (?:madur|verde|passad|gelad|fresc)\w*|madur[oa]s?|de prefer[eê]ncia\b.*|ou (?:similar|outra marca|equivalente)\b.*|pode ser\b.*|se poss[ií]vel\b.*|sem ?pressa)$/i
const NOTE_START = /^(se |do bom|bem |de prefer|ou similar|ou outra|pode ser|sem |com |mais |madur|verde|maior|menor|grande|pequeno|pequena|tipo |marca )/i

const GREETING = /^(oi+|ol[aá]|bom dia|boa (?:tarde|noite)|obrigad[oa]|valeu|pessoal|gente|galera|por favor|pf\b|segue|abaixo|ps\b|obs\b|aten[cç][aã]o|lembrando|qualquer coisa|me avis|favor|tamb[eé]m|beijos|abra[cç]os?)/i

const NUMW: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 }

interface Q {
  qty: number
  note: string
  rest: string
}
function extractQty(t: string): Q {
  let m: RegExpMatchArray | null
  if ((m = t.match(/^(\d{1,3})\s*(?:a|à|-|–|ou)\s*(\d{1,3})\s*(?:un\.?|unid\.?|unidades?|x)?\s+(?:de\s+)?(.+)$/i)) && +m[2] >= +m[1] && +m[1] > 0) return { qty: +m[2], note: `${+m[1]} a ${+m[2]}`, rest: m[3] }
  if ((m = t.match(/^(\d+(?:[.,]\d+)?)\s*(kg|quilos?|gramas?|g|litros?|l|ml)\b\.?\s*(?:de\s+)?(.+)$/i))) {
    const u = m[2].toLowerCase()
    return { qty: 1, note: `${m[1].replace('.', ',')} ${u.startsWith('quilo') ? 'kg' : u.startsWith('grama') ? 'g' : u.startsWith('litro') || u === 'l' ? 'L' : u}`, rest: m[3] }
  }
  if ((m = t.match(/^(\d{1,3})\s*[x×]\s*(.+)$/i))) return { qty: Math.max(1, +m[1]), note: '', rest: m[2] }
  if ((m = t.match(/^(\d{1,3})\s*(?:un\.?|unid\.?|unidades?|p[cç]\.?|pcs|pe[cç]as?)\s+(?:de\s+)?(.+)$/i))) return { qty: Math.max(1, +m[1]), note: '', rest: m[2] }
  if ((m = t.match(/^(\d{1,3})\s*(d[uú]zias?)\s+(?:de\s+)?(.+)$/i))) return { qty: 1, note: `${+m[1]} dúzia${+m[1] > 1 ? 's' : ''}`, rest: m[3] }
  if ((m = t.match(/^(\d{1,3})\s*(pacotes?|caixas?|garrafas?|latas?|sach[eê]s?|potes?|frascos?|bandejas?|fardos?|barras?)\s+(?:de\s+)?(.+)$/i))) return { qty: Math.max(1, +m[1]), note: m[2].toLowerCase(), rest: m[3] }
  if ((m = t.match(/^(?:1\/2|½)\s+(?:de\s+)?(.+)$/))) return { qty: 1, note: 'meio', rest: m[1] }
  if ((m = t.match(/^(meio|meia)\s+(?:de\s+)?(?:um[a]?\s+)?(.+)$/i))) return { qty: 1, note: m[1].toLowerCase(), rest: m[2] }
  if ((m = t.match(/^(\d{1,3})\s+(?:de\s+)?(.+)$/)) && +m[1] > 0) return { qty: +m[1], note: '', rest: m[2] }
  if ((m = t.match(/^(um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\s+(?!tipo\b)(?:de\s+)?(.+)$/i))) return { qty: NUMW[strip(m[1].toLowerCase())] ?? 1, note: '', rest: m[2] }
  if ((m = t.match(/^(.*\D)\s*[x×]\s*(\d{1,3})$/i))) return { qty: Math.max(1, +m[2]), note: '', rest: m[1] }
  return { qty: 1, note: '', rest: t }
}

/* ------------------------------------------------------------------ principal */
let uidN = 0
const nid = () => `pi-${Date.now().toString(36)}-${++uidN}`

export function parsePastedList(text: string, ctx: PasteContext): PasteResult {
  const products = ctx.products ?? []
  const vocab = buildVocab([...products, ...(ctx.existing ?? []).map((e) => e.name)])
  const userProducts = [...new Set([...products, ...(ctx.existing ?? []).map((e) => e.name)])]
  const resolveStore = makeStoreResolver(ctx)
  const items: PasteItem[] = []
  const notes: PasteNote[] = []
  const newStores: string[] = []
  const lines = text.split(/\r?\n/)
  let heading: { names: string[]; fix?: Fix; isNew?: boolean } | null = null
  let headingCat: string | null = null
  let counted = 0

  const addNewStore = (n: string) => {
    if (!newStores.some((x) => norm(x) === norm(n))) newStores.push(n)
  }

  const handleLine = (rawLine: string, line: string, allowSplit = true) => {
    // ---------- título (mercado ou categoria) ----------
    const core = line.replace(/\s*[:：]\s*$/, '').replace(/[-–—]+\s*$/, '').trim()
    const colon = /[:：]\s*$/.test(line)
    const wc = core.split(/\s+/).length
    if (core && !/\d/.test(core) && wc <= 5) {
      const cat = CATEGORY_HEADINGS[norm(core)]
      if (cat && (colon || (wc <= 2 && !AMBIGUOUS_HEADINGS.has(norm(core))))) {
        headingCat = cat
        return
      }
      const alt = resolveAlt(core, resolveStore)
      if (alt) {
        heading = { names: alt.map((a) => a.name), fix: alt[0].fixed ? { from: alt[0].fixed, to: alt[0].name } : undefined }
        return
      }
      if (/^(supermercados?|mercado|mercadinho|atacado|atacadista|hiper)\s+\S+/i.test(core) && !TITLE_WORDS.test(core)) {
        const n = titleCase(core)
        heading = { names: [n], isNew: true }
        addNewStore(n)
        return
      }
      const allKnown = core.split(/\s+/).every((w) => STOPWORDS.has(w.toLowerCase()) || vocab.forms.has(strip(w.toLowerCase())))
      if (colon && !allKnown && !TITLE_WORDS.test(core) && !GREETING.test(core) && wc <= 3) {
        const n = titleCase(core)
        heading = { names: [n], isNew: true }
        addNewStore(n)
        return
      }
    }
    // ---------- recado ----------
    const words = line.split(/\s+/).filter(Boolean)
    const hasKnown = words.some((w) => vocab.forms.has(strip(w.replace(/[^\p{L}]/gu, '').toLowerCase())))
    const hasQty = /^(\d|meio|meia|um\b|uma\b|dois|duas)/i.test(line)
    const isNote =
      GREETING.test(line) ||
      TITLE_WORDS.test(core) && !hasQty ||
      (/[!?]\s*$/.test(line) && words.length >= 3) ||
      (words.length >= 9 && (!hasKnown || /[.!?]$/.test(line))) ||
      words.length >= 16 ||
      (!hasKnown && !hasQty && words.length >= 4)
    if (isNote) {
      notes.push({ text: line, raw: rawLine })
      return
    }

    // ---------- vários itens na mesma linha: "tomate, cebola, alho" ----------
    const hasListComma = /(?<!\d),|,(?!\d)/.test(line)
    if (allowSplit && hasListComma && !line.includes('(')) {
      const segs = line.split(/\s*(?:(?<!\d),|,(?!\d))\s*/).filter(Boolean)
      if (segs.length > 1 && segs.slice(1).every((s) => !NOTE_START.test(s) && s.split(/\s+/).length <= 4)) {
        for (const s of segs) handleLine(rawLine, s, false)
        return
      }
    }

    // ---------- item ----------
    let t = line.replace(/^(?:comprar|pegar|trazer|buscar|preciso de|precisamos de|falta|faltou|acabou)\s+/i, '').trim()
    let storeNames: string[] = heading ? [...heading.names] : []
    let storeFix: Fix | undefined = heading?.fix
    let newStore = !!heading?.isNew

    // mercado na própria frase: "(Mix ou Sartori)", "no Sartori"
    const par = t.match(/\(([^)]+)\)\s*$/)
    if (par) {
      const alt = resolveAlt(par[1], resolveStore)
      if (alt) {
        storeNames = alt.map((a) => a.name)
        storeFix = alt[0].fixed ? { from: alt[0].fixed, to: alt[0].name } : undefined
        newStore = false
        t = t.slice(0, par.index).trim()
      }
    }
    if (!par || !resolveAlt(par[1], resolveStore)) {
      const toks = t.split(/\s+/)
      for (let i = toks.length - 1; i >= Math.max(1, toks.length - 6); i--) {
        const cand = toks.slice(i).join(' ').replace(/[.,;:!]+$/, '')
        const prev = (toks[i - 1] ?? '').toLowerCase()
        const prep = /^(no|na|nos|nas|em|do|da|pelo|pela|l[aá]|at[eé]|[-–—])$/.test(prev)
        const alt = resolveAlt(cand, resolveStore)
        if (alt && (prep || alt.every((a) => !a.fixed))) {
          storeNames = alt.map((a) => a.name)
          storeFix = alt[0].fixed ? { from: alt[0].fixed, to: alt[0].name } : undefined
          newStore = false
          let cut = i
          while (cut > 0 && /^(no|na|nos|nas|em|do|da|pelo|pela|l[aá]|at[eé]|[-–—])$/i.test(toks[cut - 1])) cut--
          t = toks.slice(0, cut).join(' ')
          break
        }
      }
    }

    // observações: parênteses, "- texto", "; texto", frases de observação no fim
    const obs: string[] = []
    t = t.replace(/\(([^)]*)\)/g, (_, g: string) => {
      if (g.trim()) obs.push(g.trim())
      return ' '
    })
    const nt = t.match(NOTE_TAIL)
    if (nt && nt.index !== undefined && nt.index > 0) {
      obs.push(nt[1].trim())
      t = t.slice(0, nt.index)
    }
    const parts = t.split(/\s+[-–—]\s+|\s*;\s*|\s*:\s+/)
    if (parts.length > 1) {
      t = parts[0]
      obs.push(...parts.slice(1).map((s) => s.trim()).filter(Boolean))
    }
    const comma = t.match(/^(.*?)\s*(?:(?<!\d),|,(?!\d))\s*(.+)$/)
    if (comma) {
      t = comma[1]
      obs.push(comma[2].trim())
    }

    const q = extractQty(t.trim())
    let name = q.rest.replace(/^(?:de|d')\s+/i, '').replace(/[.!]+$/, '').trim()
    if (!name || name.length < 2) {
      notes.push({ text: line, raw: rawLine })
      return
    }
    const c = correctName(name, vocab, userProducts)
    name = capFirst(c.name)
    const note = [q.note, ...obs].filter(Boolean).join('; ')
    items.push({
      id: nid(),
      raw: rawLine,
      name,
      quantity: q.qty,
      note,
      category: headingCat ?? guessCategory(name),
      storeNames,
      fixes: c.fixes,
      doubts: c.doubts,
      unknown: c.unknown,
      storeFix,
      newStore,
    })
  }

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue
    counted++
    const line = cleanLine(rawLine)
    if (!line) continue
    handleLine(rawLine.trim(), line)
  }

  markDuplicates(items, ctx.existing ?? [])

  return { items, notes, newStores, engine: 'local', stats: computeStats(items, counted) }
}

export function computeStats(items: PasteItem[], lines: number): PasteResult['stats'] {
  return {
    lines,
    items: items.length,
    fixed: items.filter((i) => i.fixes.length || i.storeFix).length,
    doubts: items.filter((i) => i.doubts.length || i.suspect || i.aiDoubt).length,
    dups: items.filter((i) => i.dup).length,
    unknown: items.filter((i) => i.unknown.length).length,
  }
}

/** Marca repetidos: contra a lista atual (padrão: ignorar) e dentro do próprio texto (padrão: somar). */
export function markDuplicates(items: PasteItem[], existingItems: { id: string; name: string; quantity: number }[]): void {
  const existing = new Map(existingItems.map((e) => [key(e.name), e]))
  const seen = new Map<string, number>()
  items.forEach((it, i) => {
    delete it.dup
    delete it.dupAction
    const k = key(it.name)
    const ex = existing.get(k)
    if (ex) {
      it.dup = { kind: 'existing', name: ex.name, id: ex.id }
      it.dupAction = 'skip'
    } else if (seen.has(k)) {
      const j = seen.get(k)!
      it.dup = { kind: 'paste', name: items[j].name, index: j }
      it.dupAction = 'merge'
    } else seen.set(k, i)
  })
}
