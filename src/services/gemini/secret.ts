/**
 * Chave da API do Gemini: guardada SOMENTE no IndexedDB deste aparelho (área "secret:"), nunca em localStorage,
 * backup, exportação, URL ou log. Nenhuma função aqui devolve a chave para exibição: use maskKey().
 */
import { kvDelete, kvGet, kvSet } from '@/storage/db'

const KEY = 'secret:gemini-key'
let cache: string | null | undefined

export async function getGeminiKey(): Promise<string | null> {
  if (cache !== undefined) return cache
  try {
    cache = (await kvGet<string>(KEY)) ?? null
  } catch {
    cache = null
  }
  return cache
}

/**
 * Limpa o que costuma vir junto ao colar: espaços/quebras de linha, caracteres invisíveis, aspas e prefixos
 * como "key=" ou "Bearer ". Não valida se a chave funciona — isso é papel do botão "Testar".
 */
export function cleanKey(raw: string): string {
  return raw
    .replace(/[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060\uFEFF\u00A0]/g, '')
    .trim()
    .replace(/^(?:x-goog-api-key|api[_ -]?key|key|bearer)\s*[:=]?\s*/i, '')
    .replace(/^["'“”‘’`<]+|["'“”‘’`>;,]+$/g, '')
    .trim()
}

/** Formato tolerante: sem espaços, tamanho plausível. (Chaves do Google já tiveram formatos diferentes.) */
export function looksLikeKey(k: string): boolean {
  const v = cleanKey(k)
  return v.length >= 20 && v.length <= 300 && /^[\x21-\x7E]+$/.test(v) && !/\s/.test(v)
}

export async function saveGeminiKey(k: string): Promise<{ persisted: boolean }> {
  const v = cleanKey(k)
  if (!looksLikeKey(v)) throw new Error('Chave em formato inválido.')
  await kvSet(KEY, v)
  cache = v
  try {
    // pede ao navegador que NÃO apague os dados do app (iOS/Android) — melhora a permanência
    return { persisted: (await navigator.storage?.persist?.()) ?? false }
  } catch {
    return { persisted: false }
  }
}

export async function deleteGeminiKey(): Promise<void> {
  await kvDelete(KEY)
  cache = null
}

export const maskKey = (k: string): string => `••••••••${k.slice(-4)}`

export async function isStoragePersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false
  } catch {
    return false
  }
}

export function resetGeminiKeyCacheForTests(): void {
  cache = undefined
}
