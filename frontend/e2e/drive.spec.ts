import { expect, test, type Page } from '@playwright/test'

/**
 * Full user journey on a production-like stack (see playwright.config.ts):
 * Login → Upload photo → Preview → Rename → Move to folder → Download → Trash → Restore → Logout.
 * Synthetic data only. Fails on any Content-Security-Policy violation or page error.
 */

// A real, decodable 1×1 PNG (synthetic).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

function watchForViolations(page: Page) {
  const problems: string[] = []
  page.on('console', (msg) => {
    const text = msg.text()
    if (/Content Security Policy|Refused to (load|connect|execute|apply|frame)/i.test(text)) {
      problems.push(`CSP: ${text}`)
    }
  })
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
  return problems
}

async function itemActions(page: Page, name: string) {
  await page
    .getByRole('button', { name: `Actions for ${name}` })
    .first()
    .click()
}

test('login → upload → preview → rename → move → download → trash → restore → logout', async ({
  page,
}) => {
  const violations = watchForViolations(page)

  // ---- Login (fake Cognito managed login; real backend session + real token verification)
  await page.goto('/drive')
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fdrive/)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/drive$/)
  await expect(page.getByRole('heading', { level: 1, name: 'My Drive' })).toBeVisible()

  // Session cookie is HttpOnly (not readable by page JS).
  expect(await page.evaluate(() => document.cookie)).not.toContain('__Host-pd_sid')

  // ---- Upload a photo into My Drive (browser → fake S3 presigned POST → verified complete)
  await page.getByTestId('folder-upload-input').setInputFiles({
    name: 'e2e-photo.png',
    mimeType: 'image/png',
    buffer: PNG,
  })
  await expect(page.getByRole('button', { name: /^e2e-photo\.png/ }).first()).toBeVisible({
    timeout: 20_000,
  })

  // ---- Preview: the image loads through the API redirect to the (CSP-allowed) storage origin
  await page
    .getByRole('button', { name: /^e2e-photo\.png/ })
    .first()
    .click()
  const img = page.getByRole('dialog').locator('img[src*="/api/v1/files/"]').first()
  await expect(img).toBeVisible()
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 10_000 })
    .toBeGreaterThan(0)
  await page.keyboard.press('Escape')

  // ---- Rename (extension is kept by the server)
  await itemActions(page, 'e2e-photo.png')
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const renameBox = page.getByRole('dialog').getByRole('textbox')
  await renameBox.fill('e2e-renamed')
  await renameBox.press('Enter')
  await expect(page.getByRole('button', { name: /^e2e-renamed\.png/ }).first()).toBeVisible()

  // ---- Create a folder and move the file into it
  await page.getByRole('main').getByRole('button', { name: 'New folder' }).click()
  const folderBox = page.getByRole('dialog').getByRole('textbox')
  await folderBox.fill('E2E Folder')
  await folderBox.press('Enter')
  await expect(page.getByRole('button', { name: /^E2E Folder/ }).first()).toBeVisible()

  await itemActions(page, 'e2e-renamed.png')
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  const moveDialog = page.getByRole('dialog')
  await moveDialog.getByRole('button', { name: 'Open E2E Folder' }).click()
  await moveDialog.getByRole('button', { name: 'Move here' }).click()
  await expect(page.getByRole('button', { name: /^e2e-renamed\.png/ })).toHaveCount(0)

  await page
    .getByRole('button', { name: /^E2E Folder/ })
    .first()
    .dblclick()
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Folder' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^e2e-renamed\.png/ }).first()).toBeVisible()

  // ---- Download (attachment from storage; bytes are identical to the upload)
  await itemActions(page, 'e2e-renamed.png')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Download' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('e2e-renamed.png')
  const path = await download.path()
  const { readFileSync } = await import('node:fs')
  expect(readFileSync(path).equals(PNG)).toBe(true)

  // ---- Move to trash, then restore from the Trash page
  await itemActions(page, 'e2e-renamed.png')
  await page.getByRole('menuitem', { name: 'Move to trash' }).click()
  await expect(page.getByRole('button', { name: /^e2e-renamed\.png/ })).toHaveCount(0)

  await page.goto('/trash')
  await expect(page.getByText('e2e-renamed.png')).toBeVisible()
  await page.getByRole('button', { name: 'Restore e2e-renamed.png' }).click()
  await expect(page.getByText('e2e-renamed.png')).toHaveCount(0)

  await page.goto('/drive')
  await page
    .getByRole('button', { name: /^E2E Folder/ })
    .first()
    .dblclick()
  await expect(page.getByRole('button', { name: /^e2e-renamed\.png/ }).first()).toBeVisible()

  // ---- Privacy: the service worker cache never holds API responses or storage objects
  const cached = await page.evaluate(async () => {
    if (!('caches' in window)) return []
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url)
    }
    return urls
  })
  expect(cached.filter((u) => u.includes('/api/') || u.includes(':5056'))).toEqual([])

  // ---- Logout (server session revoked; fake Cognito logout redirects to /signed-out)
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/signed-out$/)
  await page.goto('/drive')
  await expect(page).toHaveURL(/\/login/)
  const session = await page.request.get('/api/v1/auth/session')
  expect(session.status()).toBe(401)

  expect(violations).toEqual([])
})
