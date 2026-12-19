import type { Texture, TextureFilter, TextureWrap } from './types.ts'

let nextTextureId = 1

export interface TextureOptions {
  readonly filter?: TextureFilter
  readonly wrap?: TextureWrap
}

/**
 * Create a Ridgetop RGBA8 texture from raw pixel data (`width * height * 4` bytes,
 * row-major top-to-bottom where row 0 corresponds to UV `v = 0`, matching glTF 2.0).
 */
export function createTexture(
  width: number,
  height: number,
  data: Uint8Array | Uint8ClampedArray,
  options: TextureOptions = {}
): Texture {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new RangeError('Texture dimensions must be positive integers')
  }
  const expected = width * height * 4
  if (data.byteLength !== expected) {
    throw new RangeError(`Texture data length ${data.byteLength} does not match ${width}x${height}x4 (${expected})`)
  }
  const filter: TextureFilter = options.filter ?? 'linear'
  const wrap: TextureWrap = options.wrap ?? 'repeat'
  if (filter !== 'linear' && filter !== 'nearest') {
    throw new RangeError(`Unknown texture filter "${String(filter)}"`)
  }
  if (wrap !== 'repeat' && wrap !== 'clamp') {
    throw new RangeError(`Unknown texture wrap "${String(wrap)}"`)
  }
  const copy = new Uint8Array(expected)
  copy.set(data)
  return {
    width,
    height,
    data: copy,
    filter,
    wrap,
    id: nextTextureId++
  }
}

function wrapCoord(t: number, wrap: TextureWrap): number {
  if (!Number.isFinite(t)) return 0
  if (wrap === 'clamp') return t <= 0 ? 0 : t >= 1 ? 1 : t
  const f = t - Math.floor(t)
  return f < 0 ? f + 1 : f >= 1 ? 0 : f
}

/**
 * Sample a `Texture` at UV `(u, v)` in normalized `[0, 1]` RGBA.
 * Pass an optional `out` 4-element tuple for zero-allocation CPU / Canvas 2D sampling.
 */
export function sampleTexture(
  tex: Texture,
  u: number,
  v: number,
  out: [number, number, number, number] = [1, 1, 1, 1]
): [number, number, number, number] {
  const w = tex.width
  const h = tex.height
  const data = tex.data
  const wrap: TextureWrap = tex.wrap ?? 'repeat'
  const filter: TextureFilter = tex.filter ?? 'linear'
  const wu = wrapCoord(u, wrap)
  const wv = wrapCoord(v, wrap)

  if (filter === 'nearest' || (w === 1 && h === 1)) {
    let x = Math.floor(wu * w)
    let y = Math.floor(wv * h)
    if (x >= w) x = w - 1
    if (y >= h) y = h - 1
    const idx = (y * w + x) * 4
    out[0] = data[idx] * (1 / 255)
    out[1] = data[idx + 1] * (1 / 255)
    out[2] = data[idx + 2] * (1 / 255)
    out[3] = data[idx + 3] * (1 / 255)
    return out
  }

  // Bilinear sampling aligned with GPU texel centers (0.5 / dim).
  const fx = wu * w - 0.5
  const fy = wv * h - 0.5
  const ix = Math.floor(fx)
  const iy = Math.floor(fy)
  const tx = fx - ix
  const ty = fy - iy
  const itx = 1 - tx
  const ity = 1 - ty

  let x0: number, x1: number, y0: number, y1: number
  if (wrap === 'clamp') {
    x0 = ix < 0 ? 0 : ix >= w ? w - 1 : ix
    x1 = ix + 1 < 0 ? 0 : ix + 1 >= w ? w - 1 : ix + 1
    y0 = iy < 0 ? 0 : iy >= h ? h - 1 : iy
    y1 = iy + 1 < 0 ? 0 : iy + 1 >= h ? h - 1 : iy + 1
  } else {
    x0 = ((ix % w) + w) % w
    x1 = (x0 + 1) % w
    y0 = ((iy % h) + h) % h
    y1 = (y0 + 1) % h
  }

  const i00 = (y0 * w + x0) * 4
  const i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4
  const i11 = (y1 * w + x1) * 4

  const w00 = itx * ity * (1 / 255)
  const w10 = tx * ity * (1 / 255)
  const w01 = itx * ty * (1 / 255)
  const w11 = tx * ty * (1 / 255)

  out[0] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11
  out[1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11
  out[2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11
  out[3] = data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11
  return out
}

/** Check whether a byte buffer starts with the 8-byte PNG signature. */
export function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  )
}

// ---------------------------------------------------------------------------
// Zero-dependency pure-JS zlib / RFC 1951 DEFLATE decompressor + PNG decoder
// Works identically in browsers, Node, Bun, and Deno with zero external deps.
// ---------------------------------------------------------------------------

interface HuffmanTable {
  readonly counts: Uint16Array
  readonly symbols: Uint16Array
  readonly maxBits: number
}

const MAX_BITS = 15
const CODE_LEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
]
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
]
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577
]
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
]

function buildHuffman(lengths: ArrayLike<number>, count: number): HuffmanTable {
  const counts = new Uint16Array(MAX_BITS + 1)
  let maxBits = 0
  for (let i = 0; i < count; i++) {
    const len = lengths[i]
    if (len > MAX_BITS) throw new RangeError('Invalid Huffman code length')
    if (len > 0) {
      counts[len]++
      if (len > maxBits) maxBits = len
    }
  }
  const offsets = new Uint16Array(MAX_BITS + 1)
  let total = 0
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    offsets[bits] = total
    total += counts[bits]
  }
  const symbols = new Uint16Array(total)
  for (let sym = 0; sym < count; sym++) {
    const len = lengths[sym]
    if (len > 0) {
      symbols[offsets[len]++] = sym
    }
  }
  return { counts, symbols, maxBits }
}

const FIXED_LIT_TABLE = (() => {
  const lens = new Uint8Array(288)
  lens.fill(8, 0, 144)
  lens.fill(9, 144, 256)
  lens.fill(7, 256, 280)
  lens.fill(8, 280, 288)
  return buildHuffman(lens, 288)
})()

const FIXED_DIST_TABLE = (() => {
  const lens = new Uint8Array(32)
  lens.fill(5)
  return buildHuffman(lens, 32)
})()

function inflateZlib(src: Uint8Array, expectedSize?: number): Uint8Array {
  if (src.byteLength < 6) {
    throw new RangeError('Truncated zlib stream')
  }
  const cmf = src[0]
  const flg = src[1]
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0) {
    throw new RangeError('Invalid zlib header')
  }
  if ((flg & 0x20) !== 0) {
    throw new RangeError('Unsupported zlib preset dictionary')
  }

  let bytePos = 2
  let bitBuf = 0
  let bitCount = 0

  const ensureBits = (n: number) => {
    while (bitCount < n) {
      if (bytePos >= src.byteLength) throw new RangeError('Unexpected end of DEFLATE stream')
      bitBuf |= src[bytePos++] << bitCount
      bitCount += 8
    }
  }

  const readBits = (n: number): number => {
    if (n === 0) return 0
    ensureBits(n)
    const val = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCount -= n
    return val
  }

  const decodeSymbol = (table: HuffmanTable): number => {
    const { counts, symbols, maxBits } = table
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len <= maxBits; len++) {
      ensureBits(1)
      code |= bitBuf & 1
      bitBuf >>>= 1
      bitCount--
      const c = counts[len]
      if (code - c < first) {
        return symbols[index + (code - first)]
      }
      index += c
      first = (first + c) << 1
      code <<= 1
    }
    throw new RangeError('Invalid Huffman code in DEFLATE stream')
  }

  let out = new Uint8Array(expectedSize && expectedSize > 0 ? Math.min(expectedSize, 4 * 1024 * 1024) : 1024)
  let outPos = 0

  const grow = (needed: number) => {
    if (outPos + needed <= out.length) return
    let nextCap = out.length * 2
    while (nextCap < outPos + needed) nextCap *= 2
    const next = new Uint8Array(nextCap)
    next.set(out.subarray(0, outPos))
    out = next
  }

  let finalBlock = 0
  while (!finalBlock) {
    finalBlock = readBits(1)
    const btype = readBits(2)
    if (btype === 0) {
      // Stored (uncompressed) block: align to byte boundary
      bitBuf = 0
      bitCount = 0
      if (bytePos + 4 > src.byteLength) throw new RangeError('Truncated stored DEFLATE block')
      const len = src[bytePos] | (src[bytePos + 1] << 8)
      const nlen = src[bytePos + 2] | (src[bytePos + 3] << 8)
      bytePos += 4
      if ((len ^ 0xffff) !== nlen) throw new RangeError('Corrupt stored DEFLATE block length')
      if (bytePos + len > src.byteLength) throw new RangeError('Stored DEFLATE block exceeds input')
      grow(len)
      out.set(src.subarray(bytePos, bytePos + len), outPos)
      outPos += len
      bytePos += len
    } else if (btype === 1 || btype === 2) {
      let litTable: HuffmanTable
      let distTable: HuffmanTable
      if (btype === 1) {
        litTable = FIXED_LIT_TABLE
        distTable = FIXED_DIST_TABLE
      } else {
        const hlit = readBits(5) + 257
        const hdist = readBits(5) + 1
        const hclen = readBits(4) + 4
        const codeLens = new Uint8Array(19)
        for (let i = 0; i < hclen; i++) {
          codeLens[CODE_LEN_ORDER[i]] = readBits(3)
        }
        const codeTable = buildHuffman(codeLens, 19)
        const totalLens = hlit + hdist
        const allLens = new Uint8Array(totalLens)
        let idx = 0
        while (idx < totalLens) {
          const sym = decodeSymbol(codeTable)
          if (sym < 16) {
            allLens[idx++] = sym
          } else if (sym === 16) {
            if (idx === 0) throw new RangeError('Invalid Huffman repeat in DEFLATE stream')
            const repeat = readBits(2) + 3
            const prev = allLens[idx - 1]
            if (idx + repeat > totalLens) throw new RangeError('Huffman code length overflow')
            allLens.fill(prev, idx, idx + repeat)
            idx += repeat
          } else if (sym === 17) {
            const repeat = readBits(3) + 3
            if (idx + repeat > totalLens) throw new RangeError('Huffman code length overflow')
            idx += repeat
          } else if (sym === 18) {
            const repeat = readBits(7) + 11
            if (idx + repeat > totalLens) throw new RangeError('Huffman code length overflow')
            idx += repeat
          } else {
            throw new RangeError('Invalid code length symbol')
          }
        }
        litTable = buildHuffman(allLens, hlit)
        distTable = buildHuffman(allLens.subarray(hlit), hdist)
      }

      for (;;) {
        const sym = decodeSymbol(litTable)
        if (sym < 256) {
          grow(1)
          out[outPos++] = sym
        } else if (sym === 256) {
          break
        } else {
          const lenIdx = sym - 257
          if (lenIdx >= LEN_BASE.length) throw new RangeError('Invalid DEFLATE length code')
          const length = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx])
          const distSym = decodeSymbol(distTable)
          if (distSym >= DIST_BASE.length) throw new RangeError('Invalid DEFLATE distance code')
          const distance = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym])
          if (distance > outPos) throw new RangeError('DEFLATE back-reference exceeds output buffer')
          grow(length)
          let copyFrom = outPos - distance
          for (let i = 0; i < length; i++) {
            out[outPos++] = out[copyFrom++]
          }
        }
      }
    } else {
      throw new RangeError('Invalid DEFLATE block type 3')
    }
  }

  return outPos === out.length ? out : out.subarray(0, outPos)
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

/**
 * Decode a PNG byte buffer into a Ridgetop `Texture` (RGBA8, top-to-bottom).
 * Pure-JS zero-dependency implementation supporting color types 0, 2, 3, 4, 6
 * (including indexed palettes and tRNS transparency) across browsers, Node, Bun, and Deno.
 */
export function decodePng(bytes: Uint8Array | ArrayBuffer, options: TextureOptions = {}): Texture {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (!isPngBytes(u8)) {
    throw new RangeError('Invalid PNG signature')
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let hasIhdr = false
  let palette: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idatChunks: Uint8Array[] = []
  let idatTotal = 0

  while (offset + 12 <= u8.byteLength) {
    const length = dv.getUint32(offset, false)
    const type =
      String.fromCharCode(u8[offset + 4], u8[offset + 5], u8[offset + 6], u8[offset + 7])
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > u8.byteLength) {
      throw new RangeError(`Truncated PNG chunk "${type}"`)
    }

    if (type === 'IHDR') {
      if (length !== 13) throw new RangeError('Invalid PNG IHDR chunk length')
      width = dv.getUint32(dataStart, false)
      height = dv.getUint32(dataStart + 4, false)
      bitDepth = u8[dataStart + 8]
      colorType = u8[dataStart + 9]
      const compression = u8[dataStart + 10]
      const filterMethod = u8[dataStart + 11]
      const interlace = u8[dataStart + 12]
      if (!width || !height) throw new RangeError('Invalid PNG dimensions')
      if (compression !== 0 || filterMethod !== 0) {
        throw new RangeError('Unsupported PNG compression or filter method')
      }
      if (interlace !== 0) {
        throw new RangeError('Interlaced (Adam7) PNGs are not supported')
      }
      hasIhdr = true
    } else if (type === 'PLTE') {
      palette = u8.subarray(dataStart, dataEnd)
    } else if (type === 'tRNS') {
      trns = u8.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      const slice = u8.subarray(dataStart, dataEnd)
      idatChunks.push(slice)
      idatTotal += slice.byteLength
    } else if (type === 'IEND') {
      break
    }

    offset = dataEnd + 4
  }

  if (!hasIhdr || idatTotal === 0) {
    throw new RangeError('PNG is missing required IHDR or IDAT chunks')
  }

  const samplesPerPixel =
    colorType === 0 ? 1 :
    colorType === 2 ? 3 :
    colorType === 3 ? 1 :
    colorType === 4 ? 2 :
    colorType === 6 ? 4 : 0
  if (!samplesPerPixel) {
    throw new RangeError(`Unsupported PNG color type ${colorType}`)
  }
  const validBitDepth =
    (colorType === 0 && (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16)) ||
    (colorType === 3 && (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8)) ||
    ((colorType === 2 || colorType === 4 || colorType === 6) && (bitDepth === 8 || bitDepth === 16))
  if (!validBitDepth) {
    throw new RangeError(`Unsupported PNG bit depth ${bitDepth} for color type ${colorType}`)
  }

  let idatData: Uint8Array
  if (idatChunks.length === 1) {
    idatData = idatChunks[0]
  } else {
    idatData = new Uint8Array(idatTotal)
    let pos = 0
    for (const chunk of idatChunks) {
      idatData.set(chunk, pos)
      pos += chunk.byteLength
    }
  }

  const bitsPerPixel = samplesPerPixel * bitDepth
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8))
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8)
  const expectedInflated = (rowBytes + 1) * height
  const inflated = inflateZlib(idatData, expectedInflated)
  if (inflated.byteLength < expectedInflated) {
    throw new RangeError('Inflated PNG image data is truncated')
  }

  // Unfilter scanlines
  const recon = new Uint8Array(rowBytes * height)
  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (rowBytes + 1)]
    const srcOff = y * (rowBytes + 1) + 1
    const dstOff = y * rowBytes
    const prevOff = (y - 1) * rowBytes

    if (filterType === 0) {
      recon.set(inflated.subarray(srcOff, srcOff + rowBytes), dstOff)
    } else if (filterType === 1) {
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= bpp ? recon[dstOff + x - bpp] : 0
        recon[dstOff + x] = (inflated[srcOff + x] + left) & 0xff
      }
    } else if (filterType === 2) {
      for (let x = 0; x < rowBytes; x++) {
        const up = y > 0 ? recon[prevOff + x] : 0
        recon[dstOff + x] = (inflated[srcOff + x] + up) & 0xff
      }
    } else if (filterType === 3) {
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= bpp ? recon[dstOff + x - bpp] : 0
        const up = y > 0 ? recon[prevOff + x] : 0
        recon[dstOff + x] = (inflated[srcOff + x] + ((left + up) >>> 1)) & 0xff
      }
    } else if (filterType === 4) {
      for (let x = 0; x < rowBytes; x++) {
        const left = x >= bpp ? recon[dstOff + x - bpp] : 0
        const up = y > 0 ? recon[prevOff + x] : 0
        const upLeft = y > 0 && x >= bpp ? recon[prevOff + x - bpp] : 0
        recon[dstOff + x] = (inflated[srcOff + x] + paethPredictor(left, up, upLeft)) & 0xff
      }
    } else {
      throw new RangeError(`Unknown PNG scanline filter type ${filterType}`)
    }
  }

  // Expand to RGBA8
  const rgba = new Uint8Array(width * height * 4)
  if (colorType === 6 && bitDepth === 8) {
    rgba.set(recon)
  } else if (colorType === 2 && bitDepth === 8) {
    const tr = trns && trns.byteLength >= 6 ? trns[1] : -1
    const tg = trns && trns.byteLength >= 6 ? trns[3] : -1
    const tb = trns && trns.byteLength >= 6 ? trns[5] : -1
    for (let i = 0, p = 0; i < width * height; i++, p += 3) {
      const r = recon[p], g = recon[p + 1], b = recon[p + 2]
      const o = i * 4
      rgba[o] = r
      rgba[o + 1] = g
      rgba[o + 2] = b
      rgba[o + 3] = (r === tr && g === tg && b === tb) ? 0 : 255
    }
  } else if (colorType === 0 && bitDepth === 8) {
    const tGray = trns && trns.byteLength >= 2 ? trns[1] : -1
    for (let i = 0; i < width * height; i++) {
      const g = recon[i]
      const o = i * 4
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g
      rgba[o + 3] = g === tGray ? 0 : 255
    }
  } else if (colorType === 4 && bitDepth === 8) {
    for (let i = 0, p = 0; i < width * height; i++, p += 2) {
      const g = recon[p]
      const o = i * 4
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = recon[p + 1]
    }
  } else if (colorType === 3) {
    if (!palette) throw new RangeError('Indexed PNG is missing PLTE chunk')
    const mask = (1 << bitDepth) - 1
    for (let y = 0; y < height; y++) {
      const rowStart = y * rowBytes
      for (let x = 0; x < width; x++) {
        let idx: number
        if (bitDepth === 8) {
          idx = recon[rowStart + x]
        } else {
          const bitOffset = x * bitDepth
          const byte = recon[rowStart + (bitOffset >>> 3)]
          const shift = 8 - bitDepth - (bitOffset & 7)
          idx = (byte >>> shift) & mask
        }
        const pOff = idx * 3
        const o = (y * width + x) * 4
        rgba[o] = pOff < palette.byteLength ? palette[pOff] : 0
        rgba[o + 1] = pOff + 1 < palette.byteLength ? palette[pOff + 1] : 0
        rgba[o + 2] = pOff + 2 < palette.byteLength ? palette[pOff + 2] : 0
        rgba[o + 3] = trns && idx < trns.byteLength ? trns[idx] : 255
      }
    }
  } else if (bitDepth === 16) {
    for (let y = 0; y < height; y++) {
      const rowStart = y * rowBytes
      for (let x = 0; x < width; x++) {
        const src = rowStart + x * samplesPerPixel * 2
        const o = (y * width + x) * 4
        if (colorType === 6) {
          rgba[o] = recon[src]; rgba[o + 1] = recon[src + 2]; rgba[o + 2] = recon[src + 4]; rgba[o + 3] = recon[src + 6]
        } else if (colorType === 2) {
          rgba[o] = recon[src]; rgba[o + 1] = recon[src + 2]; rgba[o + 2] = recon[src + 4]; rgba[o + 3] = 255
        } else if (colorType === 4) {
          const g = recon[src]
          rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = recon[src + 2]
        } else {
          const g = recon[src]
          rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255
        }
      }
    }
  } else {
    // Sub-byte grayscale (colorType === 0, bitDepth 1/2/4)
    const maxVal = (1 << bitDepth) - 1
    for (let y = 0; y < height; y++) {
      const rowStart = y * rowBytes
      for (let x = 0; x < width; x++) {
        const bitOffset = x * bitDepth
        const byte = recon[rowStart + (bitOffset >>> 3)]
        const shift = 8 - bitDepth - (bitOffset & 7)
        const v = Math.round((((byte >>> shift) & maxVal) / maxVal) * 255)
        const o = (y * width + x) * 4
        rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255
      }
    }
  }

  return createTexture(width, height, rgba, options)
}

/**
 * Decode an encoded image buffer (PNG, or JPEG/WebP in browsers via `createImageBitmap`)
 * into a Ridgetop `Texture`.
 */
export async function decodeImage(
  bytes: Uint8Array | ArrayBuffer,
  mimeType?: string,
  options: TextureOptions = {}
): Promise<Texture> {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (isPngBytes(u8)) {
    try {
      return decodePng(u8, options)
    } catch (pngError) {
      if (typeof createImageBitmap !== 'function' || typeof Blob !== 'function') {
        throw pngError
      }
    }
  }
  if (typeof createImageBitmap === 'function' && typeof Blob === 'function') {
    const copy = new Uint8Array(u8.byteLength)
    copy.set(u8)
    const blob = new Blob([copy], { type: mimeType || 'image/png' })
    const bitmap = await createImageBitmap(blob)
    try {
      const w = bitmap.width
      const h = bitmap.height
      let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
      if (typeof OffscreenCanvas === 'function') {
        const oc = new OffscreenCanvas(w, h)
        ctx = oc.getContext('2d')
      } else if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        ctx = canvas.getContext('2d')
      }
      if (!ctx) {
        throw new Error('Unable to acquire 2D canvas context to decode image')
      }
      ctx.drawImage(bitmap, 0, 0)
      const img = ctx.getImageData(0, 0, w, h)
      return createTexture(w, h, img.data, options)
    } finally {
      bitmap.close?.()
    }
  }
  throw new RangeError(`Unsupported image format "${mimeType ?? 'unknown'}" (only PNG is supported without browser createImageBitmap)`)
}
