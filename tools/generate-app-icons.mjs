import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from '../server/browser-dom-executable.ts'

const assets = new URL('../public/', import.meta.url)
const favicon = await readFile(new URL('favicon.svg', assets), 'utf8')

function windowsIcon(images) {
  // ICONDIR followed by one 16-byte directory entry per PNG.
  const directory = Buffer.alloc(6 + images.length * 16)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + index * 16
    directory[entry] = directory[entry + 1] = size === 256 ? 0 : size
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  }
  return Buffer.concat([directory, ...images.map(({ png }) => png)])
}

const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
try {
  const page = await browser.newPage()
  await page.setContent('<style>body { margin: 0 } svg { display: block; width: 100vw; height: 100vh }</style>' + favicon)

  async function render(size) {
    await page.setViewportSize({ width: size, height: size })
    return page.screenshot({ omitBackground: true })
  }

  const images = []
  for (const size of [16, 24, 32, 48, 64, 128, 256]) images.push({ size, png: await render(size) })
  await writeFile(new URL('../apps/windows-installer/mew.ico', import.meta.url), windowsIcon(images))

  for (const size of [180, 192, 512]) {
    await writeFile(new URL(`app-icon-${size}.png`, assets), await render(size))
  }
  await page.locator('#tile rect').evaluate(rect => rect.removeAttribute('rx'))
  for (const size of [192, 512]) {
    await writeFile(new URL(`app-icon-maskable-${size}.png`, assets), await render(size))
  }

  await page.locator('svg').evaluate(svg => {
    const mark = svg.querySelector('path')
    mark.setAttribute('stroke', 'white')
    mark.setAttribute('transform', 'translate(32 32) scale(.72) translate(-32 -32)')
    svg.innerHTML = `<rect width="64" height="64" fill="black"/>${mark.outerHTML}`
  })
  for (const purpose of ['any', 'maskable']) {
    await page.locator('svg rect').evaluate((tile, radius) => tile.setAttribute('rx', radius),
      purpose === 'any' ? '8' : '0')
    for (const size of [192, 512]) {
      await writeFile(new URL(`launch-${purpose}-${size}.png`, assets), await render(size))
    }
  }

  // Android paints only the alpha channel in the status bar, so the badge has no tile. 96px covers 24dp at 4x.
  await page.locator('svg').evaluate(svg => {
    svg.querySelector('rect').remove()
    svg.querySelector('path').setAttribute('transform', 'translate(32 32) scale(1.4) translate(-32 -32)')
  })
  await writeFile(new URL('notification-badge-96.png', assets), await render(96))
} finally {
  await browser.close()
}
