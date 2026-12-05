import { useEffect, useState } from 'react'
import { Banner, Button, Card } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { cleanKey, deleteGeminiKey, getGeminiKey, isStoragePersisted, looksLikeKey, maskKey, saveGeminiKey } from '@/services/gemini/secret'
import { describeError, GeminiError, testKey } from '@/services/gemini/client'
import { toast } from '@/store/ui'

type Status = { kind: 'idle' } | { kind: 'busy'; text: string } | { kind: 'ok'; text: string } | { kind: 'err'; text: string }

/** Chave do Gemini: colada uma vez, guardada só neste aparelho. Nunca é exibida de novo (só os 4 últimos caracteres). */
export default function GeminiSection() {
  const [saved, setSaved] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [hidden, setHidden] = useState(false)

  const refresh = async () => {
    const k = await getGeminiKey()
    setSaved(k ? maskKey(k) : null)
    setPersisted(k ? await isStoragePersisted() : null)
  }
  useEffect(() => {
    void refresh()
  }, [])

  const save = async () => {
    if (!looksLikeKey(value)) {
      const n = cleanKey(value).length
      setStatus({ kind: 'err', text: n < 20 ? `Recebi só ${n} caracteres: a chave parece cortada. Copie a chave inteira do Google AI Studio.` : 'A chave tem espaços ou caracteres estranhos. Copie só a chave, sem texto extra.' })
      return
    }
    try {
      const { persisted: p } = await saveGeminiKey(value)
      setValue('')
      await refresh()
      setStatus({ kind: 'ok', text: `${p ? 'Chave salva neste aparelho (armazenamento protegido).' : 'Chave salva neste aparelho.'} Toque em Testar para confirmar com o Google.` })
    } catch {
      setStatus({ kind: 'err', text: 'Não consegui salvar a chave neste navegador.' })
    }
  }
  const test = async () => {
    const k = (value.trim() ? cleanKey(value) : '') || (await getGeminiKey())
    if (!k) {
      setStatus({ kind: 'err', text: 'Cole ou salve uma chave primeiro.' })
      return
    }
    setStatus({ kind: 'busy', text: 'Testando com o Google… (até 15 segundos)' })
    const t0 = Date.now()
    try {
      const r = await testKey(k)
      setStatus({ kind: 'ok', text: `Funcionando. Modelo: ${r.model} (${(r.ms / 1000).toFixed(1)} s).` })
    } catch (e) {
      const ge = e instanceof GeminiError ? e : null
      const bits = [ge?.step && `etapa: ${ge.step}`, ge?.status && `HTTP ${ge.status}`, `${((Date.now() - t0) / 1000).toFixed(1)} s`, typeof navigator !== 'undefined' && navigator.onLine === false ? 'aparelho sem internet' : ''].filter(Boolean)
      setStatus({ kind: 'err', text: `Não funcionou: ${describeError(e)}. (${bits.join(' · ')}) Toque em Testar para tentar de novo.` })
    }
  }
  const erase = async () => {
    await deleteGeminiKey()
    setValue('')
    await refresh()
    setStatus({ kind: 'idle' })
    toast('Chave apagada deste aparelho', 'info')
  }

  return (
    <Card className="stack" aria-label="Leitura com Gemini">
      <h2 style={{ fontSize: 16 }}>Leitura com Gemini (opcional)</h2>
      <p className="small muted">Melhora o “Colar lista”: entende abreviações e erros de digitação. Sem chave, o app usa o leitor simples, que também funciona sem internet.</p>
      {saved ? (
        <div className="row-s small" role="status"><Icon name="CircleCheck" size={18} /> Chave salva neste aparelho: <b className="num">{saved}</b></div>
      ) : (
        <div className="small muted">Nenhuma chave salva.</div>
      )}
      {saved && persisted === false && <p className="xs muted">Dica: instale o app na tela inicial para o navegador não apagar a chave por falta de uso.</p>}
      <div className="field">
        <label htmlFor="gemini-key">{saved ? 'Trocar a chave' : 'Chave da API do Gemini'}</label>
        <input id="gemini-key" className="input" type={hidden ? 'password' : 'text'} inputMode="text" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="Cole a chave aqui (uma única vez)" value={value} onChange={(e) => { setValue(e.target.value); setStatus({ kind: 'idle' }) }} />
        <button type="button" className="xs link" style={{ alignSelf: 'flex-start' }} onClick={() => setHidden((h) => !h)}>{hidden ? 'Mostrar o texto' : 'Ocultar o texto'}</button>
        <span className="hint">Crie uma chave gratuita em aistudio.google.com/apikey. Se puder, restrinja-a à “Generative Language API”.</span>
      </div>
      <div className="row-s wrap">
        <Button variant="primary" icon="Save" onClick={() => void save()} disabled={!value.trim()}>Salvar</Button>
        <Button icon="Zap" onClick={() => void test()} disabled={!value.trim() && !saved}>Testar</Button>
        <Button variant="ghost" icon="Trash2" onClick={() => void erase()} disabled={!saved && !value}>Apagar</Button>
      </div>
      {status.kind !== 'idle' && <div role="status" aria-live="polite"><Banner tone={status.kind === 'ok' ? 'good' : status.kind === 'err' ? 'danger' : 'info'}>{status.text}</Banner></div>}
      <Banner tone="info" icon="Lock">
        Privacidade: ao usar o Gemini, só o <b>texto colado</b> e os <b>nomes dos seus mercados</b> são enviados ao Google. No plano gratuito, o Google pode usar esse conteúdo para melhorar os produtos dele — não cole nada sensível. A chave fica só neste aparelho e não entra no backup.
      </Banner>
    </Card>
  )
}
