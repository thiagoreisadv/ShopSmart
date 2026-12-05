import { test, expect, type Page } from '@playwright/test'
import { openApp, seedV1 } from './helpers'

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })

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

async function criarMercados(page: Page, nomes: string[]) {
  await page.getByRole('button', { name: /Mercados/ }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Mercados da lista' })
  for (const n of nomes) {
    await sheet.getByLabel('Nome do novo mercado').fill(n)
    await sheet.getByRole('button', { name: 'Criar mercado' }).click()
  }
  await page.keyboard.press('Escape')
}
async function colar(page: Page, texto: string) {
  await page.getByRole('button', { name: 'Colar lista' }).click()
  const sheet = page.getByRole('dialog', { name: 'Colar lista' })
  await sheet.getByLabel('Texto da lista').fill(texto)
  await sheet.getByRole('button', { name: 'Analisar texto' }).click()
  const prev = page.getByRole('dialog', { name: 'Conferir antes de adicionar' })
  await expect(prev).toBeVisible()
  return prev
}

test.describe('Colar lista (360 px)', () => {
  test('lista de WhatsApp com erros: prévia destaca correções, dúvidas, repetidos e recados', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi', 'Sakurada', 'Mix', 'Sartori'])
    const prev = await colar(page, WHATSAPP)
    await expect(prev.locator('.paste-row')).toHaveCount(15 + 3) // 15 itens + 3 recados
    await expect(prev.locator('.paste-summary')).toContainText('15 itens')
    await expect(prev.getByText('corrigido: laranjs → laranja').or(prev.getByText('corrigido: laranjs → laranjas'))).toBeVisible()
    await expect(prev.getByText('corrigido: carioka → carioca')).toBeVisible()
    await expect(prev.getByText('corrigido: detergent → detergente')).toBeVisible()
    await expect(prev.getByText(/repetido: já aparece acima/).first()).toBeVisible()
    await expect(prev.getByText('Mercado: Mix ou Sartori').first()).toBeVisible()
    await expect(prev.getByText('Recado da lista (não são produtos)')).toBeVisible()
    await expect(prev.getByText('Qualquer coisa me avisem que eu ajusto!')).toBeVisible()
    await expect(prev.getByText('Texto original: ● 06 água tônica')).toBeVisible()
    // sem rolagem horizontal
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  })

  test('editar na prévia e adicionar: acrescenta à lista, agrupa por mercado e guarda observações e recado', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi', 'Sakurada', 'Mix', 'Sartori'])
    const prev = await colar(page, WHATSAPP)
    // corrige um nome, escolhe a alternativa "Sartori" para o detergente e desmarca um item
    await prev.getByLabel('Nome do item Detergente', { exact: true }).fill('Detergente neutro')
    await prev.getByLabel('Mercado de Detergente neutro').selectOption('Sartori')
    await prev.getByRole('checkbox', { name: /Não adicionar Melão/ }).click()
    await prev.getByRole('button', { name: /Adicionar \d+ itens/ }).click()
    await expect(page.getByText(/itens adicionados/)).toBeVisible()
    // agrupado por mercado, com "faltam N"
    await expect(page.locator('.store-head', { hasText: 'Panassi' })).toContainText('faltam 5') // 6 - melão desmarcado
    await expect(page.locator('.store-head', { hasText: 'Sakurada' })).toContainText('faltam 2')
    await expect(page.locator('.item-row', { hasText: 'Detergente neutro' })).toContainText('Sartori')
    await expect(page.locator('.item-row', { hasText: 'Arroz tipo 1 5kg' })).toContainText('do bom')
    await expect(page.locator('.item-row', { hasText: 'Melão' })).toHaveCount(0)
    // recado guardado e visível
    await expect(page.getByRole('note', { name: 'Recado da lista' })).toContainText('Qualquer coisa me avisem que eu ajusto!')
    await page.reload()
    await expect(page.getByRole('note', { name: 'Recado da lista' })).toBeVisible() // persistiu
  })

  test('acrescenta SEM apagar: itens, preços e histórico existentes ficam intactos; repetido é ignorado por padrão', async ({ page }) => {
    await seedV1(page)
    await openApp(page, '#/listas')
    const prev = await colar(page, 'Panassi:\nleite\n2 pão de forma\n3 arroz 5kg')
    await expect(prev.getByText(/repetido: já está na lista como “Leite”/)).toBeVisible()
    await prev.getByRole('button', { name: /Adicionar \d+ iten/ }).click()
    await expect(page.locator('.item-row', { hasText: 'Pão de forma' })).toBeVisible()
    await expect(page.locator('.item-row', { hasText: /^Leite$/ })).toHaveCount(0) // não duplicou o que já existe (nome idêntico)
    // os itens antigos continuam, com preços
    await expect(page.getByText('Arroz 5kg', { exact: true })).toBeVisible()
    await page.getByRole('tab', { name: 'Preços' }).click()
    await expect(page.getByLabel('Arroz 5kg em Atacadão')).toHaveValue('24,90')
    // v1 intacta
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('shopsmart_list_default_products')))!)).toHaveLength(2)
  })

  test('repetido: "somar quantidade" soma ao item existente', async ({ page }) => {
    await seedV1(page)
    await openApp(page, '#/listas')
    const prev = await colar(page, '3 leite')
    await prev.getByLabel(/O que fazer com Leite repetido/).selectOption('merge')
    await prev.getByRole('button', { name: /Adicionar 1 item/ }).click()
    await expect(page.getByText(/1 somado/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Diminuir Leite' }).locator('xpath=following-sibling::span')).toHaveText('9') // 6 + 3
  })

  test('dúvida de digitação é sugerida (não aplicada) e dá para aceitar; nada é descartado em silêncio', async ({ page }) => {
    await openApp(page, '#/listas')
    const prev = await colar(page, 'xablau frufru\narroz\nBoa noite!')
    await expect(prev.getByText(/não reconhecido: xablau, frufru/)).toBeVisible()
    await expect(prev.locator('.paste-row')).toHaveCount(3) // 2 itens + 1 recado: tudo visível
    await expect(prev.getByLabel('Nome do item Xablau frufru')).toHaveValue('Xablau frufru')
  })

  test('nome longo na prévia aparece inteiro (sem corte) em 360 px', async ({ page }) => {
    await openApp(page, '#/listas')
    const nome = 'Detergente Líquido Neutro Concentrado Biodegradável Ypê Aloe Vera Frasco 500 ml Leve Mais Pague Menos'
    const prev = await colar(page, nome)
    const ta = prev.getByLabel(`Nome do item ${nome}`)
    await expect(ta).toHaveValue(nome)
    const m = await ta.evaluate((el: HTMLTextAreaElement) => ({ clipped: el.scrollHeight > el.clientHeight + 2, right: el.getBoundingClientRect().right }))
    expect(m.clipped).toBe(false)
    expect(m.right).toBeLessThanOrEqual(360)
  })

  test('funciona offline: colar, conferir e adicionar sem internet', async ({ page, context }) => {
    await openApp(page, '#/listas')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.reload()
    const prev = await colar(page, 'Mix:\n06 água tônica\n6 a 8 laranjs')
    await expect(prev.getByText(/corrigido: laranjs/)).toBeVisible()
    await prev.getByRole('button', { name: /Adicionar 2 itens/ }).click()
    await expect(page.locator('.item-row', { hasText: 'Água tônica' })).toBeVisible()
    await expect(page.locator('.item-row', { hasText: 'laranj' }).first()).toContainText('6 a 8')
    await context.setOffline(false)
  })
})
