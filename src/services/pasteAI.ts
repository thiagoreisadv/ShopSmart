/** "Colar lista": usa o Gemini quando possível e cai para o leitor simples (local) quando não. */
import { parsePastedList, type PasteContext, type PasteResult } from '@/domain/paste/parse'
import { buildPrompt, GeminiFormatError, mapGeminiResult, RESPONSE_SCHEMA, SYSTEM_INSTRUCTION } from '@/domain/paste/gemini'
import { defaultGeminiDeps, describeError, generateJson, GeminiError, resolveModel, type GeminiDeps } from './gemini/client'
import { getGeminiKey } from './gemini/secret'

let quotaUntil = 0
export const resetPasteAIForTests = () => (quotaUntil = 0)

export interface ReadOptions {
  deps?: Partial<GeminiDeps>
  online?: () => boolean
  signal?: AbortSignal
  /** nomes de mercado enviados ao Gemini (somente nomes) */
  storeNames: string[]
}

const MAX_CHARS = 12_000

/** Nunca lança: em qualquer falha devolve o resultado do leitor simples com um aviso. */
export async function readPastedList(text: string, ctx: PasteContext, o: ReadOptions): Promise<PasteResult> {
  const local = (notice?: string): PasteResult => {
    const r = parsePastedList(text, ctx)
    return notice ? { ...r, notice } : r
  }
  const key = await getGeminiKey()
  if (!key) return local() // sem chave: funciona como sempre, sem insistir
  const online = o.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
  if (!online()) return local('Sem internet — usei o leitor simples.')
  if (text.length > MAX_CHARS) return local('Texto muito grande para o Gemini — usei o leitor simples.')
  const deps = defaultGeminiDeps(o.deps)
  if (deps.now() < quotaUntil) return local('Limite gratuito do Gemini atingido — usei o leitor simples. Tente de novo em alguns minutos.')
  const prompt = buildPrompt(text, o.storeNames)
  if (!prompt.lines.length) return local()
  try {
    let model = await resolveModel(key, deps, { signal: o.signal })
    const run = async (schema?: unknown) => generateJson(key, model, { system: SYSTEM_INSTRUCTION, user: prompt.userText, schema, signal: o.signal }, deps)
    let json: unknown
    try {
      json = await run(RESPONSE_SCHEMA)
    } catch (e) {
      if (e instanceof GeminiError && e.kind === 'model') {
        model = await resolveModel(key, deps, { force: true, signal: o.signal }) // modelo mudou: redescobre
        json = await run(RESPONSE_SCHEMA)
      } else if (e instanceof GeminiError && e.kind === 'bad-response' && e.status === 400) {
        json = await run(undefined) // esquema recusado: tenta só com a instrução
      } else throw e
    }
    return mapGeminiResult(json, prompt, ctx)
  } catch (e) {
    if (o.signal?.aborted) throw e
    if (e instanceof GeminiError && e.kind === 'quota') quotaUntil = deps.now() + 60_000
    const why = e instanceof GeminiError ? describeError(e) : e instanceof GeminiFormatError ? 'resposta fora do formato' : 'falha ao ler a resposta'
    return local(`Gemini indisponível (${why}) — usei o leitor simples.`)
  }
}
