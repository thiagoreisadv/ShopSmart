import { useEffect, useMemo, useRef, useState } from 'react'
import { Sheet } from './Sheet'
import { Button, Banner, TextArea } from './ui'
import { Icon } from './Icon'
import { CATEGORIES } from '@/domain/categories'
import type { PasteItem, PasteResult } from '@/domain/paste/parse'
import { readPastedList } from '@/services/pasteAI'
import { applyPaste, type EditedItem } from '@/domain/paste/apply'
import { ANY_STORE } from '@/domain/stores'
import { useAppState } from '@/store/store'
import { applyListPaste } from '@/store/actions'
import { toast } from '@/store/ui'

interface Row extends PasteItem {
  include: boolean
  storeChoice: string // '' = Qualquer mercado
  action: 'merge' | 'skip' | 'keep'
  nameFixed: boolean // correção aplicada (pode desfazer)
  originalName: string
}

/** Textarea que cresce com o conteúdo: o nome do produto nunca é cortado. */
function AutoText({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return <textarea ref={ref} rows={1} className="input paste-name" aria-label={label} value={value} onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} />
}

export default function PasteListSheet({ listId, open, onClose }: { listId: string; open: boolean; onClose: () => void }) {
  const data = useAppState((s) => s.listData[listId])
  const catalog = useAppState((s) => s.products)
  const frequent = useAppState((s) => s.frequent)
  const supermarkets = useAppState((s) => s.supermarkets)
  const purchases = useAppState((s) => s.purchases)
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [notes, setNotes] = useState<{ text: string; keep: boolean }[]>([])
  const [result, setResult] = useState<PasteResult | null>(null)
  const [canPaste, setCanPaste] = useState(false)
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (open) {
      setText('')
      setRows(null)
      setNotes([])
      setResult(null)
      setBusy(false)
      setCanPaste(typeof navigator !== 'undefined' && !!navigator.clipboard?.readText)
    }
  }, [open])

  const stores = useMemo(() => data?.stores ?? [], [data?.stores])
  const storeOptions = useMemo(() => {
    const set = new Map<string, string>()
    for (const s of stores) set.set(s.name.toLowerCase(), s.name)
    for (const r of rows ?? []) for (const n of r.storeNames) if (!set.has(n.toLowerCase())) set.set(n.toLowerCase(), n)
    return [...set.values()]
  }, [stores, rows])

  const analyze = async () => {
    if (!data || !text.trim() || busy) return
    const storeNames = [...stores.map((st) => st.name), ...supermarkets.map((x) => x.name), ...purchases.map((p) => p.supermarketName), ...data.markets.map((m) => m.name).filter((n) => !/^mercado [ab]$/i.test(n))]
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    let res: PasteResult
    try {
      res = await readPastedList(
        text,
        {
          stores: stores,
          knownStoreNames: storeNames,
          products: [...catalog.map((p) => p.name), ...Object.values(frequent).map((f) => f.name)],
          existing: data.products.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity })),
        },
        { storeNames: [...new Set(storeNames)], signal: ctrl.signal },
      )
    } catch {
      setBusy(false)
      return
    }
    setBusy(false)
    setResult(res)
    setRows(
      res.items.map((i) => ({
        ...i,
        include: !i.suspect,
        storeChoice: i.storeNames[0] ?? '',
        action: i.dupAction ?? 'keep',
        nameFixed: i.fixes.length > 0,
        originalName: i.raw,
      })),
    )
    setNotes(res.notes.map((n) => ({ text: n.text, keep: true })))
  }

  const pasteFromClipboard = async () => {
    try {
      setText(await navigator.clipboard.readText())
    } catch {
      toast('Não consegui ler a área de transferência. Cole no campo com um toque longo.', 'info')
    }
  }

  const patch = (id: string, p: Partial<Row>) => setRows((rs) => rs!.map((r) => (r.id === id ? { ...r, ...p } : r)))

  const confirm = () => {
    if (!rows || !data) return
    const edited: EditedItem[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      quantity: r.quantity,
      note: r.note,
      category: r.category,
      storeName: r.storeChoice || null,
      dupOf: r.dup ? (r.dup.kind === 'existing' ? { kind: 'existing', id: r.dup.id! } : { kind: 'paste', itemId: rows[r.dup.index!]?.id }) : undefined,
      dupAction: r.action,
      include: r.include,
    }))
    const rep = applyPaste(data, edited, notes.filter((n) => n.keep).map((n) => n.text))
    applyListPaste(listId, rep.data)
    const parts = [`${rep.added} ${rep.added === 1 ? 'item adicionado' : 'itens adicionados'}`]
    if (rep.merged) parts.push(`${rep.merged} somado${rep.merged > 1 ? 's' : ''}`)
    if (rep.skipped) parts.push(`${rep.skipped} ignorado${rep.skipped > 1 ? 's' : ''}`)
    toast(parts.join(' · '), 'success')
    onClose()
  }

  const included = rows?.filter((r) => r.include).length ?? 0
  const st = result?.stats

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={rows ? 'Conferir antes de adicionar' : 'Colar lista'}
      footer={
        rows ? (
          <>
            <Button variant="ghost" onClick={() => setRows(null)}>Voltar</Button>
            <Button variant="primary" className="grow" icon="Check" onClick={confirm} disabled={included === 0 && notes.every((n) => !n.keep)}>
              Adicionar {included} {included === 1 ? 'item' : 'itens'}
            </Button>
          </>
        ) : (
          <Button variant="primary" block icon={busy ? 'LoaderCircle' : 'Zap'} onClick={() => void analyze()} disabled={!text.trim() || busy}>{busy ? 'Lendo a lista…' : 'Analisar texto'}</Button>
        )
      }
    >
      {!rows ? (
        <div className="stack">
          <p className="small muted">Cole aqui a lista copiada do WhatsApp. Nada é salvo antes de você conferir, e o texto fica só no seu aparelho.</p>
          <TextArea label="Texto da lista" value={text} rows={9} placeholder={'Panassi:\n● 06 água tônica\n● 6 a 8 laranjas\n● meio melão'} onChange={(e) => setText(e.target.value)} />
          {canPaste && <Button icon="Copy" onClick={() => void pasteFromClipboard()}>Colar da área de transferência</Button>}
        </div>
      ) : (
        <div className="stack">
          {result!.engine === 'gemini' && <div className="xs muted"><Icon name="Sparkles" size={13} /> Lido com Gemini. Confira antes de adicionar.</div>}
          {result!.notice && <Banner tone="warn" icon="Info">{result!.notice}</Banner>}
          <div className="paste-summary small" role="status">
            <b>{st!.items}</b> {st!.items === 1 ? 'item' : 'itens'}
            {st!.fixed > 0 && <> · <span className="tag fixed">{st!.fixed} corrigido{st!.fixed > 1 ? 's' : ''}</span></>}
            {st!.doubts > 0 && <> · <span className="tag doubt">{st!.doubts} em dúvida</span></>}
            {st!.dups > 0 && <> · <span className="tag dup">{st!.dups} repetido{st!.dups > 1 ? 's' : ''}</span></>}
            {result!.newStores.length > 0 && <> · <span className="tag doubt">{result!.newStores.length} mercado novo</span></>}
          </div>
          {result!.newStores.length > 0 && <Banner tone="info" icon="Store">Mercado novo na lista: {result!.newStores.join(', ')}. Será criado ao adicionar — troque o mercado do item abaixo se não for isso.</Banner>}

          {rows.length === 0 && <Banner tone="warn">Não encontrei itens nesse texto. Confira se colou a lista certa.</Banner>}

          <div className="stack-s">
            {rows.map((r) => (
              <div key={r.id} className={`paste-row ${r.include ? '' : 'off'}`}>
                <div className="row-s" style={{ alignItems: 'flex-start' }}>
                  <button className="item-check" role="checkbox" aria-checked={r.include} aria-label={`${r.include ? 'Não adicionar' : 'Adicionar'} ${r.name}`} onClick={() => patch(r.id, { include: !r.include })} style={{ borderColor: r.include ? 'var(--primary)' : 'var(--border-strong)', background: r.include ? 'var(--primary)' : 'transparent' }}>
                    {r.include && <Icon name="Check" size={16} />}
                  </button>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <AutoText value={r.name} label={`Nome do item ${r.name}`} onChange={(v) => patch(r.id, { name: v })} />
                  </div>
                </div>
                <div className="paste-ctrls">
                  <div className="stepper sm" aria-label="Quantidade">
                    <button aria-label={`Diminuir ${r.name}`} onClick={() => patch(r.id, { quantity: Math.max(1, r.quantity - 1) })}><Icon name="Minus" /></button>
                    <span className="q num">{r.quantity}</span>
                    <button aria-label={`Aumentar ${r.name}`} onClick={() => patch(r.id, { quantity: r.quantity + 1 })}><Icon name="Plus" /></button>
                  </div>
                  <select className="select paste-store" aria-label={`Mercado de ${r.name}`} value={r.storeChoice} onChange={(e) => patch(r.id, { storeChoice: e.target.value })}>
                    <option value="">{ANY_STORE}</option>
                    {storeOptions.map((n) => <option key={n} value={n}>{n}{!stores.some((s) => s.name.toLowerCase() === n.toLowerCase()) ? ' (novo)' : ''}</option>)}
                  </select>
                  <select className="select paste-store" aria-label={`Categoria de ${r.name}`} value={r.category} onChange={(e) => patch(r.id, { category: e.target.value })}>
                    {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </div>
                <input className="input paste-note" aria-label={`Observação de ${r.name}`} placeholder="Observação (ex.: do bom)" value={r.note} onChange={(e) => patch(r.id, { note: e.target.value })} />

                {r.storeNames.length > 1 && <div className="tag-line"><span className="tag doubt">Mercado: {r.storeNames.join(' ou ')}</span><span className="xs muted">escolha acima</span></div>}
                {r.storeFix && <div className="tag-line"><span className="tag fixed">mercado corrigido: {r.storeFix.from} → {r.storeFix.to}</span></div>}
                {r.fixes.map((f) => (
                  <div key={f.from + f.to} className="tag-line">
                    <span className="tag fixed">corrigido: {f.from} → {f.to}</span>
                    {r.nameFixed && r.fixes.length > 0 && <button className="xs link" onClick={() => patch(r.id, { name: r.name.replace(f.to, f.from), fixes: r.fixes.filter((x) => x !== f) })}>desfazer</button>}
                  </div>
                ))}
                {r.doubts.map((d) => (
                  <div key={d.from} className="tag-line">
                    <span className="tag doubt">dúvida: “{d.from}” seria “{d.to}”?</span>
                    <button className="xs link" onClick={() => patch(r.id, { name: r.name.replace(d.from, d.to), doubts: r.doubts.filter((x) => x !== d), fixes: [...r.fixes, d] })}>usar “{d.to}”</button>
                  </div>
                ))}
                {r.suspect && <div className="tag-line"><span className="tag doubt">atenção: {r.suspect} (desmarcado)</span></div>}
                {r.aiDoubt && <div className="tag-line"><span className="tag doubt">dúvida do Gemini: {r.aiDoubt}</span></div>}
                {r.unknown.length > 0 && <div className="tag-line"><span className="tag unk">não reconhecido: {r.unknown.join(', ')} (mantido como digitado)</span></div>}
                {r.dup && (
                  <div className="tag-line">
                    <span className="tag dup">repetido: já {r.dup.kind === 'existing' ? 'está na lista' : 'aparece acima'} como “{r.dup.name}”</span>
                    <select className="select paste-store" style={{ maxWidth: 190 }} aria-label={`O que fazer com ${r.name} repetido`} value={r.action} onChange={(e) => patch(r.id, { action: e.target.value as Row['action'] })}>
                      <option value="merge">Somar quantidade</option>
                      <option value="skip">Não adicionar</option>
                      <option value="keep">Manter separado</option>
                    </select>
                  </div>
                )}
                <div className="xs muted paste-raw">Texto original: {r.originalName}</div>
              </div>
            ))}
          </div>

          {notes.length > 0 && (
            <div className="stack-s">
              <h3 className="section-title" style={{ margin: 0 }}>Recado da lista (não são produtos)</h3>
              {notes.map((n, i) => (
                <div key={i} className="paste-row">
                  <div className="row-s" style={{ alignItems: 'flex-start' }}>
                    <button className="item-check" role="checkbox" aria-checked={n.keep} aria-label={`${n.keep ? 'Não guardar' : 'Guardar'} o recado: ${n.text}`} onClick={() => setNotes((ns) => ns.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))} style={{ borderColor: n.keep ? 'var(--primary)' : 'var(--border-strong)', background: n.keep ? 'var(--primary)' : 'transparent' }}>
                      {n.keep && <Icon name="Check" size={16} />}
                    </button>
                    <div className="grow item-name small">{n.text}</div>
                  </div>
                </div>
              ))}
              <p className="xs muted">Se algum for um produto, volte, ajuste o texto e analise de novo.</p>
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}
