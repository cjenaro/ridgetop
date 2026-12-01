import { artBases, artModels, artPalette, createArtBuilder, createArtKit, createArtRecipe,
  modelFromArtRecipe, spriteColumn, spriteDirections } from 'ridgetop'
import type { ArtRecipe, ArtTone, SpriteAtlasSource, SpriteClip } from 'ridgetop'
import { createPartEditor, createViewComparison } from './sprite-model-editor.ts'

type Manifest = SpriteAtlasSource & { clips: Record<string, SpriteClip> }
type Asset = { image: HTMLCanvasElement; manifest: Manifest }
type Template = {
  palette: string[]; roles: ArtTone[]; palettes?: string[][]; variant: number; asset?: Asset; recipe?: ArtRecipe; dirty?: boolean
  generate(palette: string[], variant: number): Asset
}

const paletteThemes: Record<ArtTone, string>[] = [
  { ...artPalette },
  { ground: '#789882', leaf: '#2d6a62', wood: '#7b5542', stone: '#6b7e8d', ink: '#243447', accent: '#e07a52', light: '#ffdfb0', glow: '#76e4dc' },
  { ground: '#b6a57c', leaf: '#5c7c4e', wood: '#87573a', stone: '#989087', ink: '#3b333a', accent: '#d95d57', light: '#fff0c2', glow: '#f8c36c' },
  { ground: '#6d8299', leaf: '#456a78', wood: '#6e5a5c', stone: '#9fb0bd', ink: '#1e2c3d', accent: '#6ec4d8', light: '#e8f4fa', glow: '#a9f5e1' }
]

const templates: Record<string, Template> = {}
function element(id: string): HTMLElement
function element<T extends HTMLElement>(id: string, type: new () => T): T
function element<T extends HTMLElement>(id: string, type?: new () => T): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error('Missing element #' + id)
  if (type && !(el instanceof type)) throw new Error('Unexpected element type for #' + id)
  return el
}
function isArtModelName(name: string): name is keyof typeof artModels {
  return Object.hasOwn(artModels, name)
}
const art = element('art', HTMLSelectElement)
const library = document.createElement('optgroup')
library.label = 'Built-in 3D models'
function bakeRecipe(recipe: ArtRecipe) {
  const model = modelFromArtRecipe(recipe)
  return createArtKit({ models: { [recipe.name]: model } }).sprite(recipe.name)
}

function recipeTemplate(recipe: ArtRecipe): Template {
  const roles: ArtTone[] = [...new Set(recipe.parts.map(p => p.tone))]
  const baseLookup: Record<string, string | undefined> = artPalette
  const basePalette = roles.map(role => (recipe.palette[role] ?? baseLookup[role] ?? '#ffffff').replace(/^#/, ''))
  const palettes = [
    basePalette,
    ...paletteThemes.slice(1).map(theme => {
      const lookup: Record<string, string | undefined> = theme
      return roles.map(role => {
        const picked = Object.hasOwn(lookup, role) ? lookup[role] : (recipe.palette[role] ?? baseLookup[role] ?? '#ffffff')
        return (picked ?? '#ffffff').replace(/^#/, '')
      })
    })
  ]
  return { recipe, roles, palette: [...basePalette], palettes, variant: 0, generate: () => bakeRecipe(recipe) }
}
for (const name of Object.keys(artModels)) {
  if (!isArtModelName(name)) continue
  templates[name] = recipeTemplate(createArtRecipe(name))
  library.append(new Option(name[0].toUpperCase() + name.slice(1), name))
}
art.append(library)
const forms = document.createElement('optgroup')
forms.label = 'Art builder starter forms'
for (const base of artBases) {
  if (base === 'empty') continue
  const key = 'starter-' + base
  templates[key] = recipeTemplate(createArtBuilder(key, { base }).finish())
  forms.append(new Option(base[0].toUpperCase() + base.slice(1), key))
}
art.append(forms)
const opened = document.createElement('optgroup')
opened.label = 'Opened models'
const clipSelect = element('clip', HTMLSelectElement)
const frameMs = element('frame-ms', HTMLInputElement)
const preview = element('preview', HTMLCanvasElement)
const frames = element('frames')
const play = element('play', HTMLButtonElement)
const files = element('import-files', HTMLInputElement)
const recipeFile = element('recipe-file', HTMLInputElement)
const review = createViewComparison(element('model-review', HTMLDetailsElement))
const partEditor = createPartEditor(element('part-editor', HTMLDetailsElement), next => {
  const baked = bakeRecipe(next)
  templates[art.value] = { ...recipeTemplate(next), asset: baked }
  showAsset(clipSelect.value, index)
})
let asset: Asset
let imported: Asset
let importRequest = 0
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches
let animation = 0
let index = 0

function canvas(width: number, height: number) {
  const image = document.createElement('canvas')
  image.width = width
  image.height = height
  return image
}

async function importPngs(input: File[]): Promise<Asset> {
  if (!input.length) throw new Error('Choose at least one PNG frame.')
  if (input.length > 64) throw new Error('Choose up to 64 PNG frames for a sheet.')
  input.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const single = input.length === 1
  const columns = single ? 4 : input.length
  let image: HTMLCanvasElement | undefined
  let width = 0, height = 0, rise = 0
  for (const [i, file] of input.entries()) {
    if (file.type !== 'image/png' && !/\.png$/i.test(file.name)) throw new Error(file.name + ' must be a PNG.')
    const bitmap = await createImageBitmap(file)
    try {
      if (i === 0) {
        width = bitmap.width
        height = bitmap.height
        rise = single ? Math.max(1, Math.round(height / 24)) : 0
        const sheetWidth = width * columns
        const sheetHeight = height + 2 * rise
        if (Math.max(sheetWidth, sheetHeight) > 8192 || sheetWidth * sheetHeight > 16_777_216) {
          throw new Error('Use smaller frames. A sheet fits within 8192 pixels per side and 16 megapixels.')
        }
        image = canvas(sheetWidth, sheetHeight)
      }
      if (!image) throw new Error('Could not initialize sprite sheet.')
      if (bitmap.width !== width || bitmap.height !== height) {
        throw new Error(file.name + ' must match the first frame (' + width + ' × ' + height + ' px).')
      }
      const ctx = image.getContext('2d')
      if (!ctx) throw new Error('2D canvas context unavailable.')
      if (single) {
        for (const [column, y] of [2 * rise, rise, 0, rise].entries()) ctx.drawImage(bitmap, column * width, y)
      } else ctx.drawImage(bitmap, i * width, 0)
    } finally { bitmap.close() }
  }
  if (!image) throw new Error('Could not build sprite sheet.')
  const name = input[0].name.replace(/\.png$/i, '').normalize('NFKD')
    .replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'sprite'
  const clips: Record<string, SpriteClip> = single
    ? { hover: { column: 0, frames: 4, frameMs: 140 }, still: { column: 0, frames: 1, frameMs: 140 } }
    : { loop: { column: 0, frames: columns, frameMs: 100 } }
  return { image, manifest: { src: name + '-sheet.png', frameWidth: width, frameHeight: image.height, clips } }
}

function paintFrame(target: HTMLCanvasElement, column: number, row = 0) {
  const { frameWidth: w, frameHeight: h } = asset.manifest
  const ctx = target.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, target.width, target.height)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(asset.image, column * w, row * h, w, h, 0, 0, target.width, target.height)
}

function display(frame: number) {
  const clip = asset.manifest.clips[clipSelect.value]
  frames.children[index]?.setAttribute('aria-pressed', 'false')
  index = frame
  frames.children[index]?.setAttribute('aria-pressed', 'true')
  paintFrame(preview, clip.column + index, clip.row ?? 0)
  const badge = document.getElementById('stage-badge')
  if (badge) {
    const dir = clipSelect.value === 'turntable' ? spriteDirections[index] : undefined
    badge.textContent = dir
      ? `Frame ${index + 1} / ${clip.frames} · ${dir[0].toUpperCase() + dir.slice(1)}`
      : `Frame ${index + 1} / ${clip.frames}`
  }
}

function startPlayback(first = 0) {
  cancelAnimationFrame(animation)
  const clip = asset.manifest.clips[clipSelect.value]
  play.disabled = clip.frames === 1
  play.textContent = playing && !play.disabled ? 'Pause' : 'Play'
  display(first)
  if (!playing || play.disabled) return
  const start = performance.now() - first * clip.frameMs
  function advance(now: number) {
    const next = spriteColumn(clip, now - start) - clip.column
    if (index !== next) display(next)
    animation = requestAnimationFrame(advance)
  }
  animation = requestAnimationFrame(advance)
}

function showModelCode() {
  const name = art.value
  const recipe = templates[name]?.recipe
  element('live-model').hidden = !recipe
  if (recipe) {
    element('model-help').textContent = 'Save the editable model in game/art/. Assign its file to a role in the starter’s modelFiles, or place it directly with the art kit.'
    element('model-snippet').textContent = [
      "import { createArtKit, modelFromArtRecipe } from '../framework/index.js'",
      'const source = await fetch(' + JSON.stringify('art/' + recipe.name + '.art.json') + ').then(r => r.json())',
      'const art = createArtKit({ models: { [source.name]: modelFromArtRecipe(source) } })',
      'const world = art.group()',
      'world.add(source.name, [0, 0, 0])',
      'renderer.render(camera, world.batches)'
    ].join('\n')
  }
}

function showClip(first = 0) {
  const clip = asset.manifest.clips[clipSelect.value]
  const { frameWidth: w, frameHeight: h } = asset.manifest
  const path = 'art/' + asset.manifest.src.replace(/\.png$/, '.json')
  element('snippet').textContent = [
    "import { createSpriteAtlas } from '../framework/index.js'",
    'const atlas = await createSpriteAtlas(layer, ' + JSON.stringify(path) + ')',
    '', '// Draw each frame using elapsed milliseconds.',
    'atlas.begin(stage)',
    'atlas.drawClip(' + JSON.stringify(clipSelect.value) + ', now, [0, 0], { height: 0.2 })'
  ].join('\n')
  showModelCode()
  element('clip-name').textContent = clipSelect.value
  element('clip-details').textContent = w + ' × ' + h + ' px · ' + clip.frames + (clip.frames === 1 ? ' frame' : ' frames')
  frameMs.value = String(clip.frameMs)
  preview.width = w
  preview.height = h
  frames.replaceChildren()
  const scale = Math.min(1, 64 / Math.max(w, h))
  for (let frame = 0; frame < clip.frames; frame++) {
    const thumbnail = canvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
    paintFrame(thumbnail, clip.column + frame, clip.row ?? 0)
    const button = document.createElement('button')
    button.className = 'checker'
    const direction = clipSelect.value === 'turntable' ? spriteDirections[frame] : undefined
    button.setAttribute('aria-label', direction ?? ('Frame ' + (frame + 1)))
    if (direction) button.title = direction
    button.setAttribute('aria-pressed', 'false')
    button.append(thumbnail)
    button.onclick = () => { playing = false; startPlayback(frame) }
    frames.append(button)
  }
  startPlayback(first)
}

function recolor(template: Template) {
  // Keep the edited clip timings and current pose while replacing the artwork.
  template.dirty = false
  asset.image = template.generate(template.palette, template.variant).image
  review.show(art.value, asset)
  showClip(index)
}

let pendingRecolor = 0
let pendingTemplate: Template | undefined
function scheduleRecolor(template: Template) {
  if (pendingRecolor) {
    if (pendingTemplate === template) return
    cancelAnimationFrame(pendingRecolor)
    pendingRecolor = 0
  }
  pendingTemplate = template
  pendingRecolor = requestAnimationFrame(() => {
    pendingRecolor = 0
    pendingTemplate = undefined
    if (templates[art.value] === template) recolor(template)
  })
}

function showPalette(template: Template | undefined) {
  element('colors').hidden = !template
  element('next-palette').hidden = !template?.palettes
  const swatches = element('swatches')
  swatches.replaceChildren()
  template?.roles.forEach((role, i) => {
    const input = document.createElement('input')
    input.type = 'color'
    input.value = '#' + template.palette[i]
    input.oninput = () => {
      template.palette[i] = input.value.slice(1)
      if (template.recipe) template.recipe.palette[role] = input.value
      template.dirty = true
      scheduleRecolor(template)
    }
    const label = document.createElement('label')
    label.append(input, role)
    swatches.append(label)
  })
}

function showAsset(preferredClip?: string, first = 0) {
  const template = templates[art.value]
  if (template) {
    if (!template.asset) {
      template.asset = template.generate(template.palette, template.variant)
      template.dirty = false
    } else if (template.dirty) {
      template.asset.image = template.generate(template.palette, template.variant).image
      template.dirty = false
    }
    asset = template.asset
  } else {
    asset = imported
  }
  clipSelect.replaceChildren(...Object.keys(asset.manifest.clips).map(name => new Option(name, name)))
  if (preferredClip && Object.hasOwn(asset.manifest.clips, preferredClip)) clipSelect.value = preferredClip
  element('sheet-details').textContent = 'Full sheet · ' + asset.image.width + ' × ' + asset.image.height + ' px'
  showPalette(template)
  element('save-recipe').hidden = !template?.recipe
  partEditor.show(template?.recipe)
  review.show(art.value, asset)
  showClip(Math.min(first, asset.manifest.clips[clipSelect.value].frames - 1))
}

art.onchange = () => { importRequest++; element('import-status').textContent = ''; showAsset() }
clipSelect.onchange = () => showClip()
play.onclick = () => { playing = !playing; startPlayback(index) }
frameMs.onchange = () => {
  const clip = asset.manifest.clips[clipSelect.value]
  if (frameMs.checkValidity() && Number.isSafeInteger(frameMs.valueAsNumber)) {
    clip.frameMs = frameMs.valueAsNumber
    const recipe = templates[art.value]?.recipe
    if (recipe) (recipe.timings ??= {})[clipSelect.value] = clip.frameMs
  }
  frameMs.value = String(clip.frameMs)
  startPlayback(index)
}
element('next-palette').onclick = () => {
  const template = templates[art.value]
  if (!template?.palettes) return
  template.variant = (template.variant + 1) % template.palettes.length
  template.palette = [...template.palettes[template.variant]]
  const recipe = template.recipe
  if (recipe) {
    template.roles.forEach((role, i) => {
      recipe.palette[role] = '#' + template.palette[i]
    })
  }
  showPalette(template)
  recolor(template)
}
files.onchange = async () => {
  const input = Array.from(files.files ?? [])
  if (!input.length) return
  const request = ++importRequest
  const status = element('import-status')
  status.textContent = 'Reading artwork…'
  try {
    const result = await importPngs(input)
    if (request !== importRequest) return
    imported = result
    const option = art.querySelector<HTMLOptionElement>('[value=imported]') ?? new Option('', 'imported')
    option.text = input.length === 1 ? input[0].name : input.length + ' imported frames'
    art.add(option)
    art.value = 'imported'
    showAsset()
    status.textContent = ''
  } catch (error) {
    if (request === importRequest) status.textContent = 'Could not import artwork. ' + error.message
  } finally {
    if (request === importRequest) files.value = ''
  }
}

element('open-model').onclick = () => recipeFile.click()
recipeFile.onchange = async () => {
  const file = recipeFile.files?.[0]
  if (!file) return
  recipeFile.value = ''
  const request = ++importRequest
  const status = element('import-status')
  try {
    const recipe: ArtRecipe = JSON.parse(await file.text())
    if (request !== importRequest) return
    const baked = bakeRecipe(recipe)
    const key = 'recipe/' + recipe.name
    if (!templates[key]) opened.append(new Option(recipe.name, key))
    if (!opened.parentNode) art.append(opened)
    templates[key] = { ...recipeTemplate(recipe), asset: baked }
    art.value = key
    showAsset()
    status.textContent = ''
  } catch (error) {
    if (request === importRequest) status.textContent = 'Could not open model. ' + error.message
  }
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
element('save-png').onclick = () => {
  const filename = asset.manifest.src
  asset.image.toBlob(blob => {
    if (blob) download(blob, filename)
    else element('import-status').textContent = 'Could not encode the sprite sheet.'
  }, 'image/png')
}
element('save-json').onclick = () => {
  download(new Blob([JSON.stringify(asset.manifest, null, 2) + '\n'], { type: 'application/json' }),
    asset.manifest.src.replace(/\.png$/, '.json'))
}
element('save-recipe').onclick = () => {
  const recipe = templates[art.value]?.recipe
  if (!recipe) return
  download(new Blob([JSON.stringify(recipe, null, 2) + '\n'], { type: 'application/json' }), recipe.name + '.art.json')
}
showAsset()
