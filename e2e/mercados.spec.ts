import { test, expect, type Page } from '@playwright/test'
import { go, openApp, seedV1 } from './helpers'

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })

const NOME_GIGANTE = 'Arroz Parboilizado Tipo 1 Camil Pacote com 5 Quilos Edição Especial Família Grande Super Econômica'
const NOME_GIGANTE_2 = 'Detergente Líquido Neutro Concentrado Biodegradável Ypê Aloe Vera Frasco 500 ml Leve Mais Pague Menos'

async function novoMercado(page: Page, nome: string) {
  const sheet = page.getByRole('dialog', { name: 'Mercados da lista' })
  await sheet.getByLabel('Nome do novo mercado').fill(nome)
  await sheet.getByRole('button', { name: 'Criar mercado' }).click()
  await expect(sheet.getByText(nome, { exact: true })).toBeVisible()
}
async function addItem(page: Page, nome: string, mercado?: string) {
  if (mercado) await page.getByLabel('Mercado do item').selectOption({ label: mercado })
  await page.getByLabel('Adicionar item à lista').fill(nome)
  await page.getByRole('button', { name: 'Adicionar', exact: true }).click()
}
async function criarMercados(page: Page, nomes: string[]) {
  await page.getByRole('button', { name: /Mercados/ }).first().click()
  for (const n of nomes) await novoMercado(page, n)
  await page.keyboard.press('Escape')
}
const grupo = (page: Page, nome: string) => page.locator('.card', { has: page.locator('.store-head', { hasText: nome }) })

test.describe('mercados dentro da lista (360 px)', () => {
  test('data da compra: hoje por padrão e editável', async ({ page }) => {
    await openApp(page, '#/listas')
    await expect(page.getByText(/Compra: hoje/)).toBeVisible()
    await page.getByLabel('Data da compra').fill('2026-12-24')
    await expect(page.getByText(/Compra: .*24\/12\/2026/)).toBeVisible()
    await page.reload()
    await expect(page.getByText(/Compra: .*24\/12\/2026/)).toBeVisible() // persistiu
    await page.getByRole('button', { name: 'Hoje', exact: true }).click()
    await expect(page.getByText(/Compra: hoje/)).toBeVisible()
  })

  test('criar mercados, adicionar itens por mercado e ver agrupado com "faltam N"', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi', 'Sakurada', 'Mix', 'Sartori'])
    await addItem(page, 'Arroz', 'Panassi')
    await addItem(page, 'Feijão', 'Panassi')
    await addItem(page, 'Leite', 'Sakurada')
    await addItem(page, 'Pão', 'Qualquer mercado')
    await expect(grupo(page, 'Panassi')).toContainText('faltam 2')
    await expect(grupo(page, 'Sakurada')).toContainText('faltam 1')
    await expect(grupo(page, 'Qualquer mercado')).toContainText('faltam 1')
    await expect(page.locator('.store-head')).toHaveCount(3) // Mix e Sartori vazios não aparecem
    // ordem: mercados na ordem de criação, "Qualquer mercado" por último
    const heads = await page.locator('.store-head').allInnerTexts()
    expect(heads[0]).toContain('Panassi')
    expect(heads[2]).toContain('Qualquer mercado')
    // marcar comprado continua funcionando e atualiza o contador
    await page.getByRole('checkbox', { name: 'Marcar Arroz' }).click()
    await expect(grupo(page, 'Panassi')).toContainText('faltam 1')
    await expect(page.getByText('No carrinho (1)')).toBeVisible()
  })

  test('não achou o item? move para outro mercado sem apagar nem redigitar', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi', 'Sakurada'])
    await addItem(page, 'Azeite extra virgem', 'Panassi')
    await page.getByRole('button', { name: /Mover Azeite extra virgem para outro mercado/ }).click()
    await page.getByRole('dialog', { name: 'Mover para…' }).getByRole('button', { name: /Sakurada/ }).click()
    await expect(grupo(page, 'Sakurada')).toContainText('Azeite extra virgem')
    await expect(page.locator('.store-head', { hasText: 'Panassi' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Mover Azeite extra virgem para outro mercado. Mercado atual: Sakurada/ })).toBeVisible()
  })

  test('remover mercado NÃO apaga os itens; renomear mantém os itens', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Mix'])
    await addItem(page, 'Café', 'Mix')
    await addItem(page, 'Açúcar', 'Mix')
    await page.getByRole('button', { name: /Mercados/ }).first().click()
    const sheet = page.getByRole('dialog', { name: 'Mercados da lista' })
    await sheet.getByRole('button', { name: 'Renomear Mix' }).click()
    await sheet.getByLabel('Novo nome do mercado').fill('Mix Centro')
    await sheet.getByRole('button', { name: 'Salvar nome do mercado' }).click()
    await expect(sheet.getByText('2 itens')).toBeVisible()
    await sheet.getByRole('button', { name: 'Remover mercado Mix Centro' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remover mercado' }).click()
    await page.keyboard.press('Escape')
    // sem mercados, a lista volta ao formato simples, com todos os itens preservados
    await expect(page.locator('.item-row', { hasText: 'Café' })).toHaveCount(1)
    await expect(page.locator('.item-row', { hasText: 'Açúcar' })).toHaveCount(1)
    await expect(page.locator('.store-head')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Mover Café para outro mercado. Mercado atual: Qualquer mercado/ })).toBeVisible()
  })

  test('nomes MUITO longos aparecem inteiros, sem cortar, em 360 px (pendentes e comprados)', async ({ page }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Supermercado Atacadista Panassi Matriz Centro Loanda'])
    await addItem(page, NOME_GIGANTE, 'Supermercado Atacadista Panassi Matriz Centro Loanda')
    await addItem(page, NOME_GIGANTE_2)
    await page.getByRole('checkbox', { name: new RegExp('Marcar ' + NOME_GIGANTE_2.slice(0, 20)) }).click() // este vira "comprado"
    const checkOverflow = async (nome: string) => {
      const row = page.locator('.item-row', { hasText: nome })
      await expect(row).toHaveCount(1) // espera a animação de saída terminar
      await expect(row).toBeVisible()
      const name = row.locator('.item-name').first()
      await expect(name).toHaveText(nome) // texto completo no DOM
      const m = await name.evaluate((el) => {
        const cs = getComputedStyle(el)
        const lh = parseFloat(cs.lineHeight) || 18
        return { ellipsis: cs.textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap', clipped: el.scrollHeight > el.clientHeight + 1, lines: Math.round(el.getBoundingClientRect().height / lh), w: el.getBoundingClientRect().right }
      })
      expect(m.ellipsis, 'sem reticências').toBe(false)
      expect(m.clipped, 'sem corte vertical').toBe(false)
      expect(m.lines, 'quebra em várias linhas').toBeGreaterThan(1)
      expect(m.w).toBeLessThanOrEqual(360)
      // todos os controles dentro da tela
      for (const b of await row.locator('button').all()) {
        const r = (await b.boundingBox())!
        expect(r.x).toBeGreaterThanOrEqual(0)
        expect(r.x + r.width).toBeLessThanOrEqual(360.5)
        expect(r.height).toBeGreaterThanOrEqual(28)
      }
    }
    await checkOverflow(NOME_GIGANTE) // pendente
    await checkOverflow(NOME_GIGANTE_2) // comprado
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    // o controle de marcar/desmarcar continua acessível no item longo
    await page.getByRole('checkbox', { name: new RegExp('Desmarcar ' + NOME_GIGANTE_2.slice(0, 20)) }).click()
    await expect(page.getByText(/No carrinho \(/)).toHaveCount(0)
  })

  test('compartilhar: texto separado por mercado, com data', async ({ page }) => {
    await page.addInitScript(() => { (window as unknown as { __wa: string }).__wa = ''; window.open = ((u: string) => { (window as unknown as { __wa: string }).__wa = decodeURIComponent(String(u)); return null }) as typeof window.open })
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi', 'Sakurada'])
    await addItem(page, 'Arroz', 'Panassi')
    await addItem(page, 'Leite', 'Sakurada')
    await addItem(page, 'Pão', 'Qualquer mercado')
    await page.getByLabel('Data da compra').fill('2026-12-06')
    await page.getByRole('button', { name: 'Compartilhar' }).click()
    const t = await page.evaluate(() => (window as unknown as { __wa: string }).__wa)
    expect(t).toContain('06/12/2026')
    expect(t).toMatch(/Panassi\* — faltam 1[\s\S]*- 1x Arroz[\s\S]*Sakurada\* — faltam 1[\s\S]*- 1x Leite[\s\S]*Qualquer mercado\* — faltam 1[\s\S]*- 1x Pão/)
  })

  test('exportar e importar preservam mercado de cada item e a data', async ({ page, context }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi'])
    await addItem(page, 'Arroz', 'Panassi')
    await addItem(page, 'Pão', 'Qualquer mercado')
    await page.getByLabel('Data da compra').fill('2026-12-06')
    await page.getByRole('button', { name: /Minha Lista/ }).first().click()
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog', { name: 'Minhas listas' }).getByRole('button', { name: 'Exportar' }).click()])
    const fs = await import('node:fs')
    const file = (await dl.path())!
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(j.purchaseDate).toBe('2026-12-06')
    expect(j.stores.map((s: { name: string }) => s.name)).toEqual(['Panassi'])
    expect(j.products.find((p: { name: string }) => p.name === 'Arroz').storeId).toBe(j.stores[0].id)
    expect(j.products.find((p: { name: string }) => p.name === 'Pão').storeId).toBeUndefined()
    // outro aparelho
    const ctx2 = await context.browser()!.newContext({ viewport: { width: 360, height: 740 } })
    const p2 = await ctx2.newPage()
    await p2.goto('./#/listas')
    await p2.getByRole('button', { name: /Minha Lista/ }).first().click()
    await p2.getByRole('dialog', { name: 'Minhas listas' }).locator('input[type=file]').setInputFiles(file)
    await expect(p2.getByText(/Lista “Minha Lista” importada/)).toBeVisible()
    await expect(p2.getByText(/Compra: .*06\/12\/2026/)).toBeVisible()
    await expect(p2.locator('.card', { has: p2.locator('.store-head', { hasText: 'Panassi' }) })).toContainText('Arroz')
    await ctx2.close()
  })

  test('listas antigas (v1): nada se perde; itens ficam em "Qualquer mercado"; preços e comparação intactos', async ({ page }) => {
    await seedV1(page)
    await openApp(page, '#/listas')
    await expect(page.getByText('Arroz 5kg')).toBeVisible()
    await expect(page.getByText('tipo 1')).toBeVisible()
    await expect(page.getByText(/Compra: /)).toBeVisible()
    await expect(page.getByRole('button', { name: /Mover Arroz 5kg para outro mercado. Mercado atual: Qualquer mercado/ })).toBeVisible()
    await page.getByRole('tab', { name: 'Preços' }).click()
    await expect(page.getByLabel('Arroz 5kg em Atacadão')).toHaveValue('24,90')
    await page.getByRole('tab', { name: 'Comparar' }).click()
    await expect(page.locator('section.hero')).toContainText('Atacadão')
    // atribuir mercado de compra não muda a comparação
    await page.getByRole('tab', { name: 'Lista' }).click()
    await criarMercados(page, ['Panassi'])
    await page.getByRole('button', { name: /Mover Arroz 5kg/ }).click()
    await page.getByRole('dialog', { name: 'Mover para…' }).getByRole('button', { name: /Panassi/ }).click()
    await page.getByRole('tab', { name: 'Comparar' }).click()
    await expect(page.locator('section.hero')).toContainText('Atacadão')
    await expect(page.locator('section.hero')).toContainText('R$ 73,47')
    // v1 intacta
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('shopsmart_list_default_products')))!)).toHaveLength(2)
  })

  test('funciona offline: mover item e criar mercado sem internet', async ({ page, context }) => {
    await openApp(page, '#/listas')
    await criarMercados(page, ['Panassi'])
    await addItem(page, 'Arroz', 'Panassi')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('Arroz', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: /Mercados/ }).first().click()
    await novoMercado(page, 'Sakurada')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /Mover Arroz para outro mercado/ }).click()
    await page.getByRole('dialog', { name: 'Mover para…' }).getByRole('button', { name: /Sakurada/ }).click()
    await expect(grupo(page, 'Sakurada')).toContainText('Arroz')
    await page.waitForTimeout(400) // deixa a gravação local terminar antes de recarregar
    await page.reload()
    await expect(grupo(page, 'Sakurada')).toContainText('Arroz')
    await context.setOffline(false)
  })
})
