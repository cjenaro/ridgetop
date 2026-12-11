/**
 * Zero-dependency GLSL ES 3.00 fragment shader preprocessor, parser, AST,
 * uniform reflector, and multi-target transpiler (WebGL 2 GLSL ES 3.00,
 * WebGPU WGSL, and Godot 4 `.gdshader`).
 *
 * Designed so games built on Ridgetop can drop in standalone or modular
 * procedural GLSL ES 3.00 studies (such as `gokayfem/glsl-studies`) and run
 * them across all Ridgetop backends with zero external dependencies.
 */

export type ShaderTarget = 'glsl' | 'wgsl' | 'gdshader'
export type ShaderMode = 'backdrop' | 'post'
export type ShaderUniformType = 'float' | 'int' | 'vec2' | 'vec3' | 'vec4' | 'sampler2D'

export interface ShaderUniformInfo {
  readonly name: string
  readonly type: ShaderUniformType
  /** Float offset inside the packed custom-uniform buffer (each custom uniform uses 4 floats / 16 bytes for WGSL alignment). */
  readonly floatOffset: number
  /** Number of scalar components (1..4, or 0 for sampler2D). */
  readonly components: number
}

export interface ShaderReflection {
  readonly mode: ShaderMode
  readonly outputVar: string
  readonly usesResolution: boolean
  readonly usesTime: boolean
  readonly usesSunDir: boolean
  readonly usesCameraPos: boolean
  readonly usesCameraDir: boolean
  readonly usesScene: boolean
  /** Component count if `iResolution` was explicitly declared (`2` or `3`), otherwise `3`. */
  readonly iResolutionComponents: 2 | 3
  readonly customUniforms: readonly ShaderUniformInfo[]
  /** Total float count of the packed WGSL uniform buffer (header + custom uniforms). */
  readonly uniformBufferFloats: number
}

export interface CompiledShaderResult {
  readonly target: ShaderTarget
  readonly vertex: string
  readonly fragment: string
  /** Combined module (for WGSL or Godot where vertex + fragment live in one source). */
  readonly code: string
  readonly reflection: ShaderReflection
}

export interface TranspileOptions {
  readonly mode?: ShaderMode
}

export class GlslTranspileError extends Error {
  readonly line: number
  readonly column: number
  constructor(message: string, line = 1, column = 1) {
    super(`GLSL transpile error at ${line}:${column}: ${message}`)
    this.name = 'GlslTranspileError'
    this.line = line
    this.column = column
  }
}

/** Header layout in floats for WGSL uniform struct:
 * [0..3]   uResolution (vec2f), uTime (f32), _pad0 (f32)
 * [4..7]   uSunDir (vec4f)
 * [8..11]  uCameraPos (vec4f)
 * [12..15] uCameraDir (vec4f)
 */
export const SHADER_HEADER_FLOATS = 16

const BUILTIN_UNIFORM_NAMES = new Set([
  'uResolution', 'iResolution',
  'uTime', 'iTime',
  'uSunDir',
  'uCameraPos',
  'uCameraDir',
  'uScene'
])

// ---------------------------------------------------------------------------
// 1. Source composition & preprocessor
// ---------------------------------------------------------------------------

interface MacroDef {
  readonly params: readonly string[] | null
  readonly body: string
}

function stripComments(source: string): string {
  let out = ''
  let i = 0
  const n = source.length
  while (i < n) {
    const ch = source[i]
    const next = i + 1 < n ? source[i + 1] : ''
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i++
    } else if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(source[i] === '*' && i + 1 < n && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n'
        i++
      }
      i += 2
    } else {
      out += ch
      i++
    }
  }
  return out
}

function joinContinuedLines(source: string): string {
  return source.replace(/\\\r?\n/g, ' ')
}

function substituteMacroArgs(body: string, params: readonly string[], args: readonly string[]): string {
  // Replace whole-word occurrences of parameter names in macro body,
  // skipping member/swizzle accesses preceded by `.` (e.g. `uv.x`).
  return body.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (ident, offset: number, src: string) => {
    let prev = offset - 1
    while (prev >= 0 && (src[prev] === ' ' || src[prev] === '\t')) prev--
    if (prev >= 0 && src[prev] === '.') return ident
    const idx = params.indexOf(ident)
    return idx >= 0 ? `(${args[idx] ?? ''})` : ident
  })
}

function expandMacrosInLine(line: string, macros: ReadonlyMap<string, MacroDef>, depth = 0): string {
  if (depth > 16 || macros.size === 0) return line
  let out = ''
  let i = 0
  const n = line.length
  let changed = false
  while (i < n) {
    const ch = line[i]
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i
      i++
      while (i < n && /[A-Za-z0-9_]/.test(line[i])) i++
      const ident = line.slice(start, i)
      const isPartOfNumber = start > 0 && /[0-9]/.test(line[start - 1])
      let prev = start - 1
      while (prev >= 0 && (line[prev] === ' ' || line[prev] === '\t')) prev--
      const isMemberAccess = prev >= 0 && line[prev] === '.'
      const macro = (isPartOfNumber || isMemberAccess) ? undefined : macros.get(ident)
      if (!macro) {
        out += ident
        continue
      }
      if (macro.params === null) {
        out += macro.body
        changed = true
      } else {
        let j = i
        while (j < n && (line[j] === ' ' || line[j] === '\t')) j++
        if (j < n && line[j] === '(') {
          j++
          const args: string[] = []
          let current = ''
          let parenDepth = 1
          while (j < n && parenDepth > 0) {
            const c = line[j]
            if (c === '(') {
              parenDepth++
              current += c
            } else if (c === ')') {
              parenDepth--
              if (parenDepth === 0) {
                args.push(current.trim())
                j++
                break
              }
              current += c
            } else if (c === ',' && parenDepth === 1) {
              args.push(current.trim())
              current = ''
            } else {
              current += c
            }
            j++
          }
          out += substituteMacroArgs(macro.body, macro.params, args)
          i = j
          changed = true
        } else {
          out += ident
        }
      }
    } else {
      out += ch
      i++
    }
  }
  return changed ? expandMacrosInLine(out, macros, depth + 1) : out
}

interface PpToken {
  readonly kind: 'num' | 'ident' | 'op' | 'eof'
  readonly value: string
}

function tokenizePpExpr(expr: string): PpToken[] {
  const tokens: PpToken[] = []
  let i = 0
  const n = expr.length
  while (i < n) {
    const ch = expr[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue }
    if (ch >= '0' && ch <= '9') {
      const start = i
      if (ch === '0' && i + 1 < n && (expr[i + 1] === 'x' || expr[i + 1] === 'X')) {
        i += 2
        while (i < n && /[0-9a-fA-F]/.test(expr[i])) i++
      } else {
        while (i < n && /[0-9]/.test(expr[i])) i++
        if (i < n && expr[i] === '.') {
          i++
          while (i < n && /[0-9]/.test(expr[i])) i++
        }
      }
      while (i < n && /[uUlLfF]/.test(expr[i])) i++
      tokens.push({ kind: 'num', value: expr.slice(start, i) })
      continue
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i
      i++
      while (i < n && /[A-Za-z0-9_]/.test(expr[i])) i++
      tokens.push({ kind: 'ident', value: expr.slice(start, i) })
      continue
    }
    const two = expr.slice(i, i + 2)
    if (two === '&&' || two === '||' || two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '<<' || two === '>>') {
      tokens.push({ kind: 'op', value: two })
      i += 2
      continue
    }
    tokens.push({ kind: 'op', value: ch })
    i++
  }
  tokens.push({ kind: 'eof', value: '' })
  return tokens
}

function resolveDefinedOps(expr: string, macros: ReadonlyMap<string, MacroDef>): string {
  return expr.replace(
    /\bdefined\s*(?:\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)|([A-Za-z_][A-Za-z0-9_]*))/g,
    (_m, a: string | undefined, b: string | undefined) => (macros.has(a ?? b ?? '') ? '1' : '0')
  )
}

function evaluateIfCondition(expr: string, macros: ReadonlyMap<string, MacroDef>): boolean {
  const withDefined = resolveDefinedOps(expr, macros)
  const expanded = resolveDefinedOps(expandMacrosInLine(withDefined, macros), macros).trim()
  if (expanded === '') return false

  const tokens = tokenizePpExpr(expanded)
  let pos = 0
  const peek = () => tokens[pos]
  const next = () => tokens[pos++]
  const match = (v: string) => {
    if (peek().value === v) { pos++; return true }
    return false
  }

  function parseTernary(): number {
    const cond = parseLogicalOr()
    if (match('?')) {
      const thenVal = parseTernary()
      match(':')
      const elseVal = parseTernary()
      return cond !== 0 ? thenVal : elseVal
    }
    return cond
  }

  function parseLogicalOr(): number {
    let left = parseLogicalAnd()
    while (match('||')) {
      const right = parseLogicalAnd()
      left = (left !== 0 || right !== 0) ? 1 : 0
    }
    return left
  }

  function parseLogicalAnd(): number {
    let left = parseBitOr()
    while (match('&&')) {
      const right = parseBitOr()
      left = (left !== 0 && right !== 0) ? 1 : 0
    }
    return left
  }

  function parseBitOr(): number {
    let left = parseBitXor()
    while (match('|')) {
      left = left | parseBitXor()
    }
    return left
  }

  function parseBitXor(): number {
    let left = parseBitAnd()
    while (match('^')) {
      left = left ^ parseBitAnd()
    }
    return left
  }

  function parseBitAnd(): number {
    let left = parseEquality()
    while (match('&')) {
      left = left & parseEquality()
    }
    return left
  }

  function parseEquality(): number {
    let left = parseRelational()
    while (peek().value === '==' || peek().value === '!=') {
      const op = next().value
      const right = parseRelational()
      left = op === '==' ? (left === right ? 1 : 0) : (left !== right ? 1 : 0)
    }
    return left
  }

  function parseRelational(): number {
    let left = parseShift()
    while (peek().value === '<' || peek().value === '<=' || peek().value === '>' || peek().value === '>=') {
      const op = next().value
      const right = parseShift()
      if (op === '<') left = left < right ? 1 : 0
      else if (op === '<=') left = left <= right ? 1 : 0
      else if (op === '>') left = left > right ? 1 : 0
      else left = left >= right ? 1 : 0
    }
    return left
  }

  function parseShift(): number {
    let left = parseAdditive()
    while (peek().value === '<<' || peek().value === '>>') {
      const op = next().value
      const right = parseAdditive()
      left = op === '<<' ? (left << right) : (left >> right)
    }
    return left
  }

  function parseAdditive(): number {
    let left = parseMultiplicative()
    while (peek().value === '+' || peek().value === '-') {
      const op = next().value
      const right = parseMultiplicative()
      left = op === '+' ? left + right : left - right
    }
    return left
  }

  function parseMultiplicative(): number {
    let left = parseUnary()
    while (peek().value === '*' || peek().value === '/' || peek().value === '%') {
      const op = next().value
      const right = parseUnary()
      if (op === '*') left = left * right
      else if (op === '/') left = right === 0 ? 0 : Math.trunc(left / right)
      else left = right === 0 ? 0 : left % right
    }
    return left
  }

  function parseUnary(): number {
    const v = peek().value
    if (v === '+') { next(); return +parseUnary() }
    if (v === '-') { next(); return -parseUnary() }
    if (v === '!') { next(); return parseUnary() === 0 ? 1 : 0 }
    if (v === '~') { next(); return ~parseUnary() }
    return parsePrimary()
  }

  function parsePrimary(): number {
    const tok = peek()
    if (tok.value === '(') {
      next()
      const val = parseTernary()
      match(')')
      return val
    }
    if (tok.kind === 'num') {
      next()
      const isHex = /^0[xX]/.test(tok.value)
      const cleaned = isHex ? tok.value.replace(/[uUlL]+$/, '') : tok.value.replace(/[uUlLfF]+$/, '')
      const n = isHex
        ? Number.parseInt(cleaned, 16)
        : /^0[0-7]+$/.test(cleaned)
          ? Number.parseInt(cleaned, 8)
          : Number(cleaned)
      return Number.isFinite(n) ? n : 0
    }
    if (tok.kind === 'ident') {
      next()
      if (tok.value === 'true') return 1
      if (tok.value === 'false') return 0
      // In GLSL/C preprocessors, undefined identifiers evaluate to 0 (false).
      return 0
    }
    if (tok.kind !== 'eof') next()
    return 0
  }

  const val = parseTernary()
  return Number.isFinite(val) && val !== 0
}

/**
 * Compose one or more GLSL ES 3.00 sources (e.g. `[commonGlsl, studyGlsl]`),
 * stripping duplicate `#version` / `precision` directives and expanding
 * `#define` / `#ifdef` / `#ifndef` / `#if` preprocessor directives.
 */
export function composeGlslSources(sources: string | readonly string[]): string {
  const list = typeof sources === 'string' ? [sources] : sources
  if (list.length === 0) throw new GlslTranspileError('At least one GLSL source string is required')
  const combined = list.map(s => joinContinuedLines(stripComments(s))).join('\n')
  const lines = combined.split(/\r?\n/)
  const macros = new Map<string, MacroDef>()
  const condStack: { active: boolean; parentActive: boolean; seenTrue: boolean }[] = []
  const output: string[] = []

  const isActive = () => condStack.length === 0 || condStack[condStack.length - 1].active

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith('#')) {
      const dir = trimmed.slice(1).trim()
      if (dir.startsWith('version') || dir.startsWith('extension') || dir.startsWith('pragma')) {
        output.push('')
        continue
      }
      if (/^ifdef\s+/.test(dir)) {
        const name = dir.replace(/^ifdef\s+/, '').trim().split(/\s+/)[0]
        const parentActive = isActive()
        const active = parentActive && macros.has(name)
        condStack.push({ active, parentActive, seenTrue: active })
        output.push('')
        continue
      }
      if (/^ifndef\s+/.test(dir)) {
        const name = dir.replace(/^ifndef\s+/, '').trim().split(/\s+/)[0]
        const parentActive = isActive()
        const active = parentActive && !macros.has(name)
        condStack.push({ active, parentActive, seenTrue: active })
        output.push('')
        continue
      }
      if (/^if(?:\s+|(?=[(!~+-]))/.test(dir)) {
        const parentActive = isActive()
        const active = parentActive && evaluateIfCondition(dir.slice(2), macros)
        condStack.push({ active, parentActive, seenTrue: active })
        output.push('')
        continue
      }
      if (/^elif(?:\s+|(?=[(!~+-]))/.test(dir)) {
        const top = condStack[condStack.length - 1]
        if (top) {
          const active = top.parentActive && !top.seenTrue && evaluateIfCondition(dir.slice(4), macros)
          top.active = active
          if (active) top.seenTrue = true
        }
        output.push('')
        continue
      }
      if (dir === 'else') {
        const top = condStack[condStack.length - 1]
        if (top) {
          top.active = top.parentActive && !top.seenTrue
          top.seenTrue = true
        }
        output.push('')
        continue
      }
      if (dir === 'endif') {
        condStack.pop()
        output.push('')
        continue
      }
      if (!isActive()) {
        output.push('')
        continue
      }
      if (/^define\s+/.test(dir)) {
        const rest = dir.replace(/^define\s+/, '').trim()
        const fnMatch = /^([A-Za-z_][A-Za-z0-9_]*)\(([^)]*)\)\s*(.*)$/.exec(rest)
        if (fnMatch) {
          const params = fnMatch[2].trim() ? fnMatch[2].split(',').map(p => p.trim()) : []
          macros.set(fnMatch[1], { params, body: fnMatch[3].trim() })
        } else {
          const objMatch = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+(.*))?$/.exec(rest)
          if (objMatch) {
            macros.set(objMatch[1], { params: null, body: (objMatch[2] ?? '').trim() })
          }
        }
        output.push('')
        continue
      }
      if (/^undef\s+/.test(dir)) {
        const name = dir.replace(/^undef\s+/, '').trim().split(/\s+/)[0]
        macros.delete(name)
        output.push('')
        continue
      }
      output.push('')
      continue
    }

    if (!isActive()) {
      output.push('')
      continue
    }
    if (/^precision\s+(lowp|mediump|highp)\s+[A-Za-z0-9_]+\s*;$/.test(trimmed)) {
      output.push('')
      continue
    }
    output.push(expandMacrosInLine(rawLine, macros))
  }

  return output.join('\n')
}

// ---------------------------------------------------------------------------
// 2. Lexer
// ---------------------------------------------------------------------------

type TokenKind = 'ident' | 'number' | 'op' | 'punct' | 'eof'

interface Token {
  readonly kind: TokenKind
  readonly value: string
  readonly line: number
  readonly col: number
}

const MULTI_OPS = new Set([
  '<<=', '>>=',
  '++', '--', '<=', '>=', '==', '!=', '&&', '||', '<<', '>>',
  '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|='
])

const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '|', '^', '?', ':'])
const PUNCTS = new Set(['(', ')', '{', '}', '[', ']', ';', ',', '.'])

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let line = 1
  let col = 1
  const n = source.length

  while (i < n) {
    const ch = source[i]
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      col++
      continue
    }
    if (ch === '\n') {
      i++
      line++
      col = 1
      continue
    }

    const startCol = col
    // Identifier / keyword
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) { i++; col++ }
      tokens.push({ kind: 'ident', value: source.slice(start, i), line, col: startCol })
      continue
    }

    // Number literal (int, hex, float, scientific, trailing f/u)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      const start = i
      if (ch === '0' && i + 1 < n && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        i += 2; col += 2
        while (i < n && /[0-9a-fA-F]/.test(source[i])) { i++; col++ }
      } else {
        while (i < n && source[i] >= '0' && source[i] <= '9') { i++; col++ }
        if (i < n && source[i] === '.') {
          i++; col++
          while (i < n && source[i] >= '0' && source[i] <= '9') { i++; col++ }
        }
        if (i < n && (source[i] === 'e' || source[i] === 'E')) {
          i++; col++
          if (i < n && (source[i] === '+' || source[i] === '-')) { i++; col++ }
          while (i < n && source[i] >= '0' && source[i] <= '9') { i++; col++ }
        }
      }
      if (i < n && (source[i] === 'f' || source[i] === 'F' || source[i] === 'u' || source[i] === 'U')) {
        i++; col++
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), line, col: startCol })
      continue
    }

    // 3-char / 2-char operators
    const three = source.slice(i, i + 3)
    if (MULTI_OPS.has(three)) {
      tokens.push({ kind: 'op', value: three, line, col: startCol })
      i += 3; col += 3
      continue
    }
    const two = source.slice(i, i + 2)
    if (MULTI_OPS.has(two)) {
      tokens.push({ kind: 'op', value: two, line, col: startCol })
      i += 2; col += 2
      continue
    }
    if (SINGLE_OPS.has(ch)) {
      tokens.push({ kind: 'op', value: ch, line, col: startCol })
      i++; col++
      continue
    }
    if (PUNCTS.has(ch)) {
      tokens.push({ kind: 'punct', value: ch, line, col: startCol })
      i++; col++
      continue
    }

    throw new GlslTranspileError(`Unexpected character '${ch}'`, line, startCol)
  }

  tokens.push({ kind: 'eof', value: '', line, col })
  return tokens
}

// ---------------------------------------------------------------------------
// 3. AST definitions
// ---------------------------------------------------------------------------

type GlslExpr =
  | { kind: 'ident'; name: string }
  | { kind: 'number'; raw: string; isFloat: boolean; isUint: boolean }
  | { kind: 'bool'; value: boolean }
  | { kind: 'unary'; op: string; expr: GlslExpr; prefix: boolean }
  | { kind: 'binary'; op: string; left: GlslExpr; right: GlslExpr }
  | { kind: 'assign'; op: string; left: GlslExpr; right: GlslExpr }
  | { kind: 'ternary'; cond: GlslExpr; thenExpr: GlslExpr; elseExpr: GlslExpr }
  | { kind: 'call'; callee: string; arrayCtor?: boolean; args: GlslExpr[] }
  | { kind: 'member'; object: GlslExpr; property: string }
  | { kind: 'index'; object: GlslExpr; index: GlslExpr }

interface VarDeclarator {
  readonly name: string
  readonly arraySize?: GlslExpr
  readonly init?: GlslExpr
}

type GlslStmt =
  | { kind: 'block'; stmts: GlslStmt[] }
  | { kind: 'var'; isConst: boolean; typeName: string; declarators: VarDeclarator[] }
  | { kind: 'if'; cond: GlslExpr; thenBranch: GlslStmt; elseBranch?: GlslStmt }
  | { kind: 'for'; init?: Extract<GlslStmt, { kind: 'var' }> | GlslExpr; cond?: GlslExpr; step?: GlslExpr; body: GlslStmt }
  | { kind: 'while'; cond: GlslExpr; body: GlslStmt }
  | { kind: 'doWhile'; body: GlslStmt; cond: GlslExpr }
  | { kind: 'switch'; expr: GlslExpr; cases: { test?: GlslExpr; stmts: GlslStmt[] }[] }
  | { kind: 'return'; expr?: GlslExpr }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'discard' }
  | { kind: 'expr'; expr: GlslExpr }
  | { kind: 'empty' }

interface FuncParam {
  readonly qualifier: 'in' | 'out' | 'inout'
  readonly isConst: boolean
  readonly typeName: string
  readonly name: string
  readonly arraySize?: GlslExpr
}

type TopLevelDecl =
  | { kind: 'struct'; name: string; fields: { typeName: string; name: string; arraySize?: GlslExpr }[] }
  | { kind: 'uniform'; typeName: string; name: string; arraySize?: GlslExpr }
  | { kind: 'io'; qualifier: 'in' | 'out'; typeName: string; name: string }
  | { kind: 'globalVar'; isConst: boolean; typeName: string; declarators: VarDeclarator[] }
  | { kind: 'func'; returnType: string; name: string; params: FuncParam[]; body?: GlslStmt[] }

interface GlslProgram {
  readonly decls: TopLevelDecl[]
}

// ---------------------------------------------------------------------------
// 4. Recursive-descent parser
// ---------------------------------------------------------------------------

const BUILTIN_TYPES = new Set([
  'void', 'bool', 'int', 'uint', 'float',
  'vec2', 'vec3', 'vec4',
  'ivec2', 'ivec3', 'ivec4',
  'uvec2', 'uvec3', 'uvec4',
  'bvec2', 'bvec3', 'bvec4',
  'mat2', 'mat3', 'mat4',
  'mat2x2', 'mat2x3', 'mat2x4',
  'mat3x2', 'mat3x3', 'mat3x4',
  'mat4x2', 'mat4x3', 'mat4x4',
  'sampler2D', 'samplerCube', 'sampler3D'
])

const PRECISION_QUALIFIERS = new Set(['lowp', 'mediump', 'highp'])
const INTERP_QUALIFIERS = new Set(['flat', 'smooth', 'centroid', 'invariant'])
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|=', '<<=', '>>='])

class GlslParser {
  private readonly tokens: Token[]
  private pos = 0
  private readonly structNames = new Set<string>()

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]
  }

  private next(): Token {
    const tok = this.peek()
    if (this.pos < this.tokens.length - 1) this.pos++
    return tok
  }

  private match(value: string): boolean {
    if (this.peek().value === value) {
      this.next()
      return true
    }
    return false
  }

  private expect(value: string): Token {
    const tok = this.peek()
    if (tok.value !== value) {
      throw new GlslTranspileError(`Expected '${value}', got '${tok.value || 'EOF'}'`, tok.line, tok.col)
    }
    return this.next()
  }

  private expectIdent(): Token {
    const tok = this.peek()
    if (tok.kind !== 'ident') {
      throw new GlslTranspileError(`Expected identifier, got '${tok.value || 'EOF'}'`, tok.line, tok.col)
    }
    return this.next()
  }

  private isTypeName(name: string): boolean {
    return BUILTIN_TYPES.has(name) || this.structNames.has(name)
  }

  private skipLayoutAndQualifiers(): void {
    while (true) {
      const v = this.peek().value
      if (v === 'layout') {
        this.next()
        if (this.match('(')) {
          let depth = 1
          while (depth > 0 && this.peek().kind !== 'eof') {
            const t = this.next().value
            if (t === '(') depth++
            else if (t === ')') depth--
          }
        }
        continue
      }
      if (PRECISION_QUALIFIERS.has(v) || INTERP_QUALIFIERS.has(v)) {
        this.next()
        continue
      }
      break
    }
  }

  parseProgram(): GlslProgram {
    const decls: TopLevelDecl[] = []
    while (this.peek().kind !== 'eof') {
      if (this.match(';')) continue
      decls.push(this.parseTopLevel())
    }
    return { decls }
  }

  private parseTopLevel(): TopLevelDecl {
    this.skipLayoutAndQualifiers()
    const tok = this.peek()

    if (tok.value === 'struct') {
      return this.parseStruct()
    }

    if (tok.value === 'uniform') {
      this.next()
      this.skipLayoutAndQualifiers()
      const typeName = this.expectIdent().value
      const name = this.expectIdent().value
      const arraySize = this.parseOptionalArraySize()
      this.expect(';')
      return { kind: 'uniform', typeName, name, arraySize }
    }

    if (tok.value === 'in' || tok.value === 'out') {
      const qualifier: 'in' | 'out' = this.next().value === 'in' ? 'in' : 'out'
      this.skipLayoutAndQualifiers()
      const typeName = this.expectIdent().value
      const name = this.expectIdent().value
      this.parseOptionalArraySize()
      this.expect(';')
      return { kind: 'io', qualifier, typeName, name }
    }

    let isConst = false
    if (this.match('const')) {
      isConst = true
    }
    this.skipLayoutAndQualifiers()
    const typeName = this.expectIdent().value
    const name = this.expectIdent().value

    // Function declaration or definition
    if (!isConst && this.peek().value === '(') {
      this.next()
      const params: FuncParam[] = []
      if (this.peek().value !== ')') {
        if (this.peek().value === 'void' && this.peek(1).value === ')') {
          this.next()
        } else {
          do {
            params.push(this.parseFuncParam())
          } while (this.match(','))
        }
      }
      this.expect(')')
      if (this.match(';')) {
        return { kind: 'func', returnType: typeName, name, params }
      }
      const bodyBlock = this.parseBlock()
      return { kind: 'func', returnType: typeName, name, params, body: bodyBlock.stmts }
    }

    // Global variable(s)
    const declarators: VarDeclarator[] = []
    const firstArray = this.parseOptionalArraySize()
    const firstInit = this.match('=') ? this.parseAssignmentExpr() : undefined
    declarators.push({ name, arraySize: firstArray, init: firstInit })
    while (this.match(',')) {
      const n2 = this.expectIdent().value
      const a2 = this.parseOptionalArraySize()
      const i2 = this.match('=') ? this.parseAssignmentExpr() : undefined
      declarators.push({ name: n2, arraySize: a2, init: i2 })
    }
    this.expect(';')
    return { kind: 'globalVar', isConst, typeName, declarators }
  }

  private parseStruct(): TopLevelDecl {
    this.expect('struct')
    const name = this.expectIdent().value
    this.structNames.add(name)
    this.expect('{')
    const fields: { typeName: string; name: string; arraySize?: GlslExpr }[] = []
    while (this.peek().value !== '}' && this.peek().kind !== 'eof') {
      this.skipLayoutAndQualifiers()
      const typeName = this.expectIdent().value
      do {
        const fieldName = this.expectIdent().value
        const arraySize = this.parseOptionalArraySize()
        fields.push({ typeName, name: fieldName, arraySize })
      } while (this.match(','))
      this.expect(';')
    }
    this.expect('}')
    this.expect(';')
    return { kind: 'struct', name, fields }
  }

  private parseFuncParam(): FuncParam {
    let isConst = false
    let qualifier: 'in' | 'out' | 'inout' = 'in'
    while (true) {
      const v = this.peek().value
      if (v === 'const') { isConst = true; this.next() }
      else if (v === 'in' || v === 'out' || v === 'inout') {
        const q = this.next().value
        qualifier = q === 'in' ? 'in' : q === 'out' ? 'out' : 'inout'
      }
      else if (PRECISION_QUALIFIERS.has(v)) { this.next() }
      else break
    }
    const typeName = this.expectIdent().value
    const name = this.peek().kind === 'ident' ? this.next().value : `_p${this.pos}`
    const arraySize = this.parseOptionalArraySize()
    return { qualifier, isConst, typeName, name, arraySize }
  }

  private parseOptionalArraySize(): GlslExpr | undefined {
    if (!this.match('[')) return undefined
    if (this.match(']')) return { kind: 'number', raw: '0', isFloat: false, isUint: false }
    const expr = this.parseExpr()
    this.expect(']')
    return expr
  }

  private parseBlock(): { kind: 'block'; stmts: GlslStmt[] } {
    this.expect('{')
    const stmts: GlslStmt[] = []
    while (this.peek().value !== '}' && this.peek().kind !== 'eof') {
      stmts.push(this.parseStmt())
    }
    this.expect('}')
    return { kind: 'block', stmts }
  }

  private looksLikeVarDecl(): boolean {
    let idx = 0
    if (this.peek(idx).value === 'const') idx++
    while (PRECISION_QUALIFIERS.has(this.peek(idx).value)) idx++
    const t = this.peek(idx)
    if (t.kind !== 'ident' || !this.isTypeName(t.value)) return false
    const next = this.peek(idx + 1)
    return next.kind === 'ident'
  }

  private parseVarDecl(consumeSemi = true): Extract<GlslStmt, { kind: 'var' }> {
    const isConst = this.match('const')
    this.skipLayoutAndQualifiers()
    const typeName = this.expectIdent().value
    const declarators: VarDeclarator[] = []
    do {
      const name = this.expectIdent().value
      const arraySize = this.parseOptionalArraySize()
      const init = this.match('=') ? this.parseAssignmentExpr() : undefined
      declarators.push({ name, arraySize, init })
    } while (this.match(','))
    if (consumeSemi) this.expect(';')
    return { kind: 'var', isConst, typeName, declarators }
  }

  private parseStmt(): GlslStmt {
    const tok = this.peek()
    if (tok.value === '{') return this.parseBlock()
    if (tok.value === ';') { this.next(); return { kind: 'empty' } }
    if (tok.value === 'if') {
      this.next()
      this.expect('(')
      const cond = this.parseExpr()
      this.expect(')')
      const thenBranch = this.parseStmt()
      const elseBranch = this.match('else') ? this.parseStmt() : undefined
      return { kind: 'if', cond, thenBranch, elseBranch }
    }
    if (tok.value === 'for') {
      this.next()
      this.expect('(')
      let init: Extract<GlslStmt, { kind: 'var' }> | GlslExpr | undefined
      if (!this.match(';')) {
        if (this.looksLikeVarDecl()) {
          init = this.parseVarDecl(true)
        } else {
          init = this.parseExpr()
          this.expect(';')
        }
      }
      const cond = this.peek().value === ';' ? undefined : this.parseExpr()
      this.expect(';')
      const step = this.peek().value === ')' ? undefined : this.parseExpr()
      this.expect(')')
      const body = this.parseStmt()
      return { kind: 'for', init, cond, step, body }
    }
    if (tok.value === 'while') {
      this.next()
      this.expect('(')
      const cond = this.parseExpr()
      this.expect(')')
      const body = this.parseStmt()
      return { kind: 'while', cond, body }
    }
    if (tok.value === 'do') {
      this.next()
      const body = this.parseStmt()
      this.expect('while')
      this.expect('(')
      const cond = this.parseExpr()
      this.expect(')')
      this.expect(';')
      return { kind: 'doWhile', body, cond }
    }
    if (tok.value === 'switch') {
      this.next()
      this.expect('(')
      const expr = this.parseExpr()
      this.expect(')')
      this.expect('{')
      const cases: { test?: GlslExpr; stmts: GlslStmt[] }[] = []
      while (this.peek().value !== '}' && this.peek().kind !== 'eof') {
        let test: GlslExpr | undefined
        if (this.match('case')) {
          test = this.parseExpr()
          this.expect(':')
        } else if (this.match('default')) {
          this.expect(':')
        } else {
          throw new GlslTranspileError(`Expected 'case' or 'default' in switch`, this.peek().line, this.peek().col)
        }
        const stmts: GlslStmt[] = []
        while (this.peek().value !== 'case' && this.peek().value !== 'default' && this.peek().value !== '}' && this.peek().kind !== 'eof') {
          stmts.push(this.parseStmt())
        }
        cases.push({ test, stmts })
      }
      this.expect('}')
      return { kind: 'switch', expr, cases }
    }
    if (tok.value === 'return') {
      this.next()
      const expr = this.peek().value === ';' ? undefined : this.parseExpr()
      this.expect(';')
      return { kind: 'return', expr }
    }
    if (tok.value === 'break') { this.next(); this.expect(';'); return { kind: 'break' } }
    if (tok.value === 'continue') { this.next(); this.expect(';'); return { kind: 'continue' } }
    if (tok.value === 'discard') { this.next(); this.expect(';'); return { kind: 'discard' } }
    if (this.looksLikeVarDecl()) return this.parseVarDecl(true)

    const expr = this.parseExpr()
    this.expect(';')
    return { kind: 'expr', expr }
  }

  private parseExpr(): GlslExpr {
    let left = this.parseAssignmentExpr()
    while (this.match(',')) {
      const right = this.parseAssignmentExpr()
      left = { kind: 'binary', op: ',', left, right }
    }
    return left
  }

  private parseAssignmentExpr(): GlslExpr {
    const left = this.parseTernaryExpr()
    const op = this.peek().value
    if (ASSIGN_OPS.has(op)) {
      this.next()
      const right = this.parseAssignmentExpr()
      return { kind: 'assign', op, left, right }
    }
    return left
  }

  private parseTernaryExpr(): GlslExpr {
    const cond = this.parseLogicalOr()
    if (this.match('?')) {
      const thenExpr = this.parseExpr()
      this.expect(':')
      const elseExpr = this.parseTernaryExpr()
      return { kind: 'ternary', cond, thenExpr, elseExpr }
    }
    return cond
  }

  private parseLogicalOr(): GlslExpr {
    let left = this.parseLogicalAnd()
    while (this.match('||')) {
      left = { kind: 'binary', op: '||', left, right: this.parseLogicalAnd() }
    }
    return left
  }

  private parseLogicalAnd(): GlslExpr {
    let left = this.parseBitOr()
    while (this.match('&&')) {
      left = { kind: 'binary', op: '&&', left, right: this.parseBitOr() }
    }
    return left
  }

  private parseBitOr(): GlslExpr {
    let left = this.parseBitXor()
    while (this.match('|')) {
      left = { kind: 'binary', op: '|', left, right: this.parseBitXor() }
    }
    return left
  }

  private parseBitXor(): GlslExpr {
    let left = this.parseBitAnd()
    while (this.match('^')) {
      left = { kind: 'binary', op: '^', left, right: this.parseBitAnd() }
    }
    return left
  }

  private parseBitAnd(): GlslExpr {
    let left = this.parseEquality()
    while (this.match('&')) {
      left = { kind: 'binary', op: '&', left, right: this.parseEquality() }
    }
    return left
  }

  private parseEquality(): GlslExpr {
    let left = this.parseRelational()
    while (this.peek().value === '==' || this.peek().value === '!=') {
      const op = this.next().value
      left = { kind: 'binary', op, left, right: this.parseRelational() }
    }
    return left
  }

  private parseRelational(): GlslExpr {
    let left = this.parseShift()
    while (this.peek().value === '<' || this.peek().value === '<=' || this.peek().value === '>' || this.peek().value === '>=') {
      const op = this.next().value
      left = { kind: 'binary', op, left, right: this.parseShift() }
    }
    return left
  }

  private parseShift(): GlslExpr {
    let left = this.parseAdditive()
    while (this.peek().value === '<<' || this.peek().value === '>>') {
      const op = this.next().value
      left = { kind: 'binary', op, left, right: this.parseAdditive() }
    }
    return left
  }

  private parseAdditive(): GlslExpr {
    let left = this.parseMultiplicative()
    while (this.peek().value === '+' || this.peek().value === '-') {
      const op = this.next().value
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() }
    }
    return left
  }

  private parseMultiplicative(): GlslExpr {
    let left = this.parseUnary()
    while (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%') {
      const op = this.next().value
      left = { kind: 'binary', op, left, right: this.parseUnary() }
    }
    return left
  }

  private parseUnary(): GlslExpr {
    const v = this.peek().value
    if (v === '+' || v === '-' || v === '!' || v === '~' || v === '++' || v === '--') {
      this.next()
      return { kind: 'unary', op: v, expr: this.parseUnary(), prefix: true }
    }
    return this.parsePostfix()
  }

  private parsePostfix(): GlslExpr {
    let expr = this.parsePrimary()
    while (true) {
      if (this.match('.')) {
        const property = this.expectIdent().value
        expr = { kind: 'member', object: expr, property }
      } else if (this.match('[')) {
        const index = this.parseExpr()
        this.expect(']')
        expr = { kind: 'index', object: expr, index }
      } else if (this.peek().value === '++' || this.peek().value === '--') {
        const op = this.next().value
        expr = { kind: 'unary', op, expr, prefix: false }
      } else {
        break
      }
    }
    return expr
  }

  private parsePrimary(): GlslExpr {
    const tok = this.peek()
    if (tok.kind === 'number') {
      this.next()
      const raw = tok.value
      const isUint = raw.endsWith('u') || raw.endsWith('U')
      const isFloat = !isUint && (raw.includes('.') || raw.includes('e') || raw.includes('E') || raw.endsWith('f') || raw.endsWith('F'))
      return { kind: 'number', raw, isFloat, isUint }
    }
    if (tok.value === 'true' || tok.value === 'false') {
      this.next()
      return { kind: 'bool', value: tok.value === 'true' }
    }
    if (tok.kind === 'ident') {
      this.next()
      // Array constructor syntax: `vec3[](a, b)` or `float[4](...)`
      if (this.isTypeName(tok.value) && this.peek().value === '[') {
        const saved = this.pos
        this.next() // '['
        if (this.peek().value !== ']') this.parseExpr()
        if (this.match(']') && this.peek().value === '(') {
          this.next()
          const args: GlslExpr[] = []
          if (this.peek().value !== ')') {
            do { args.push(this.parseAssignmentExpr()) } while (this.match(','))
          }
          this.expect(')')
          return { kind: 'call', callee: tok.value, arrayCtor: true, args }
        }
        this.pos = saved
      }
      if (this.match('(')) {
        const args: GlslExpr[] = []
        if (this.peek().value !== ')') {
          do { args.push(this.parseAssignmentExpr()) } while (this.match(','))
        }
        this.expect(')')
        return { kind: 'call', callee: tok.value, args }
      }
      return { kind: 'ident', name: tok.value }
    }
    if (this.match('(')) {
      const inner = this.parseExpr()
      this.expect(')')
      return inner
    }
    throw new GlslTranspileError(`Unexpected token '${tok.value || 'EOF'}'`, tok.line, tok.col)
  }
}

// ---------------------------------------------------------------------------
// 5. Reflection
// ---------------------------------------------------------------------------

function uniformComponents(type: ShaderUniformType): number {
  switch (type) {
    case 'float':
    case 'int':
      return 1
    case 'vec2':
      return 2
    case 'vec3':
      return 3
    case 'vec4':
      return 4
    case 'sampler2D':
      return 0
  }
}

function isSupportedUniformType(typeName: string): typeName is ShaderUniformType {
  return typeName === 'float' || typeName === 'int' || typeName === 'vec2' ||
    typeName === 'vec3' || typeName === 'vec4' || typeName === 'sampler2D'
}

function walkExprIdentifiers(expr: GlslExpr | undefined, visit: (name: string) => void): void {
  if (!expr) return
  switch (expr.kind) {
    case 'ident': visit(expr.name); break
    case 'unary': walkExprIdentifiers(expr.expr, visit); break
    case 'binary':
    case 'assign':
      walkExprIdentifiers(expr.left, visit)
      walkExprIdentifiers(expr.right, visit)
      break
    case 'ternary':
      walkExprIdentifiers(expr.cond, visit)
      walkExprIdentifiers(expr.thenExpr, visit)
      walkExprIdentifiers(expr.elseExpr, visit)
      break
    case 'call':
      for (const arg of expr.args) walkExprIdentifiers(arg, visit)
      break
    case 'member':
      walkExprIdentifiers(expr.object, visit)
      break
    case 'index':
      walkExprIdentifiers(expr.object, visit)
      walkExprIdentifiers(expr.index, visit)
      break
  }
}

function walkStmtIdentifiers(stmt: GlslStmt | undefined, visit: (name: string) => void): void {
  if (!stmt) return
  switch (stmt.kind) {
    case 'block':
      for (const s of stmt.stmts) walkStmtIdentifiers(s, visit)
      break
    case 'var':
      for (const d of stmt.declarators) {
        walkExprIdentifiers(d.arraySize, visit)
        walkExprIdentifiers(d.init, visit)
      }
      break
    case 'if':
      walkExprIdentifiers(stmt.cond, visit)
      walkStmtIdentifiers(stmt.thenBranch, visit)
      walkStmtIdentifiers(stmt.elseBranch, visit)
      break
    case 'for':
      if (stmt.init) {
        if (stmt.init.kind === 'var') {
          walkStmtIdentifiers(stmt.init, visit)
        } else {
          walkExprIdentifiers(stmt.init, visit)
        }
      }
      walkExprIdentifiers(stmt.cond, visit)
      walkExprIdentifiers(stmt.step, visit)
      walkStmtIdentifiers(stmt.body, visit)
      break
    case 'while':
    case 'doWhile':
      walkExprIdentifiers(stmt.cond, visit)
      walkStmtIdentifiers(stmt.body, visit)
      break
    case 'switch':
      walkExprIdentifiers(stmt.expr, visit)
      for (const c of stmt.cases) {
        walkExprIdentifiers(c.test, visit)
        for (const s of c.stmts) walkStmtIdentifiers(s, visit)
      }
      break
    case 'return':
    case 'expr':
      walkExprIdentifiers(stmt.expr, visit)
      break
  }
}

function reflectProgram(program: GlslProgram, mode: ShaderMode): ShaderReflection {
  const referenced = new Set<string>()
  const declaredUniforms = new Map<string, string>()
  let outputVar = 'fragColor'
  let hasMain = false

  for (const decl of program.decls) {
    if (decl.kind === 'uniform') {
      declaredUniforms.set(decl.name, decl.typeName)
    } else if (decl.kind === 'io' && decl.qualifier === 'out' && decl.typeName === 'vec4') {
      outputVar = decl.name
    } else if (decl.kind === 'globalVar') {
      for (const d of decl.declarators) walkExprIdentifiers(d.init, n => referenced.add(n))
    } else if (decl.kind === 'func') {
      if (decl.name === 'main' && decl.body) hasMain = true
      if (decl.body) {
        for (const s of decl.body) walkStmtIdentifiers(s, n => referenced.add(n))
      }
    }
  }

  if (!hasMain) {
    throw new GlslTranspileError('Fragment shader must define void main()')
  }

  const customUniforms: ShaderUniformInfo[] = []
  let floatOffset = SHADER_HEADER_FLOATS
  for (const [name, typeName] of declaredUniforms) {
    if (BUILTIN_UNIFORM_NAMES.has(name)) continue
    if (!isSupportedUniformType(typeName)) {
      throw new GlslTranspileError(`Unsupported uniform type '${typeName}' for uniform '${name}'`)
    }
    const components = uniformComponents(typeName)
    customUniforms.push({
      name,
      type: typeName,
      floatOffset: typeName === 'sampler2D' ? -1 : floatOffset,
      components
    })
    if (typeName !== 'sampler2D') floatOffset += 4
  }

  const iResType = declaredUniforms.get('iResolution')
  const iResolutionComponents: 2 | 3 = iResType === 'vec2' ? 2 : 3

  return {
    mode,
    outputVar,
    usesResolution: declaredUniforms.has('uResolution') || declaredUniforms.has('iResolution') ||
      referenced.has('uResolution') || referenced.has('iResolution'),
    usesTime: declaredUniforms.has('uTime') || declaredUniforms.has('iTime') ||
      referenced.has('uTime') || referenced.has('iTime'),
    usesSunDir: declaredUniforms.has('uSunDir') || referenced.has('uSunDir'),
    usesCameraPos: declaredUniforms.has('uCameraPos') || referenced.has('uCameraPos'),
    usesCameraDir: declaredUniforms.has('uCameraDir') || referenced.has('uCameraDir'),
    usesScene: mode === 'post' || declaredUniforms.has('uScene') || referenced.has('uScene'),
    iResolutionComponents,
    customUniforms,
    uniformBufferFloats: floatOffset
  }
}

// ---------------------------------------------------------------------------
// 6. Emitters: Normalized GLSL ES 3.00, WebGPU WGSL, Godot 4 .gdshader
// ---------------------------------------------------------------------------

export const FULLSCREEN_GLSL_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID & 1) << 2, (gl_VertexID & 2) << 1) - 1.0;
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 1.0, 1.0);
}`

function emitGlsl(composedSource: string, program: GlslProgram, reflection: ShaderReflection): CompiledShaderResult {
  const declaredUniforms = new Set<string>()
  let hasOutColor = false
  for (const decl of program.decls) {
    if (decl.kind === 'uniform') declaredUniforms.add(decl.name)
    if (decl.kind === 'io' && decl.qualifier === 'out' && decl.typeName === 'vec4') hasOutColor = true
  }

  const header: string[] = ['#version 300 es', 'precision highp float;', 'precision highp int;']
  if (!declaredUniforms.has('uResolution')) header.push('uniform vec2 uResolution;')
  if (!declaredUniforms.has('uTime')) header.push('uniform float uTime;')
  if (!declaredUniforms.has('uSunDir') && reflection.usesSunDir) header.push('uniform vec3 uSunDir;')
  if (!declaredUniforms.has('uCameraPos') && reflection.usesCameraPos) header.push('uniform vec3 uCameraPos;')
  if (!declaredUniforms.has('uCameraDir') && reflection.usesCameraDir) header.push('uniform vec3 uCameraDir;')
  if (reflection.usesScene && !declaredUniforms.has('uScene')) header.push('uniform sampler2D uScene;')
  if (!hasOutColor) header.push(`out vec4 ${reflection.outputVar};`)

  // Support Shadertoy aliases `iResolution` / `iTime` if referenced without declaration.
  let body = composedSource
  if (body.includes('iResolution') && !declaredUniforms.has('iResolution')) {
    header.push('#define iResolution vec3(uResolution, 1.0)')
  }
  if (body.includes('iTime') && !declaredUniforms.has('iTime')) {
    header.push('#define iTime uTime')
  }

  const fragment = header.join('\n') + '\n' + body.trim() + '\n'
  return {
    target: 'glsl',
    vertex: FULLSCREEN_GLSL_VERTEX,
    fragment,
    code: fragment,
    reflection
  }
}

// --- WGSL Emitter ---

const GLSL_TO_WGSL_TYPE: Readonly<Record<string, string>> = {
  void: 'void',
  bool: 'bool',
  int: 'i32',
  uint: 'u32',
  float: 'f32',
  vec2: 'vec2f',
  vec3: 'vec3f',
  vec4: 'vec4f',
  ivec2: 'vec2i',
  ivec3: 'vec3i',
  ivec4: 'vec4i',
  uvec2: 'vec2u',
  uvec3: 'vec3u',
  uvec4: 'vec4u',
  bvec2: 'vec2<bool>',
  bvec3: 'vec3<bool>',
  bvec4: 'vec4<bool>',
  mat2: 'mat2x2f',
  mat3: 'mat3x3f',
  mat4: 'mat4x4f',
  mat2x2: 'mat2x2f',
  mat2x3: 'mat2x3f',
  mat2x4: 'mat2x4f',
  mat3x2: 'mat3x2f',
  mat3x3: 'mat3x3f',
  mat3x4: 'mat3x4f',
  mat4x2: 'mat4x2f',
  mat4x3: 'mat4x3f',
  mat4x4: 'mat4x4f'
}

const WGSL_BUILTIN_RENAMES: Readonly<Record<string, string>> = {
  inversesqrt: 'inverseSqrt',
  dFdx: 'dpdx',
  dFdy: 'dpdy',
  faceforward: 'faceForward',
  mix: 'mix',
  fract: 'fract',
  clamp: 'clamp',
  smoothstep: 'smoothstep',
  step: 'step',
  length: 'length',
  distance: 'distance',
  dot: 'dot',
  cross: 'cross',
  normalize: 'normalize',
  reflect: 'reflect',
  refract: 'refract',
  pow: 'pow',
  exp: 'exp',
  exp2: 'exp2',
  log: 'log',
  log2: 'log2',
  sqrt: 'sqrt',
  abs: 'abs',
  sign: 'sign',
  floor: 'floor',
  ceil: 'ceil',
  round: 'round',
  trunc: 'trunc',
  min: 'min',
  max: 'max',
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  asin: 'asin',
  acos: 'acos',
  sinh: 'sinh',
  cosh: 'cosh',
  tanh: 'tanh',
  determinant: 'determinant',
  transpose: 'transpose',
  any: 'any',
  all: 'all'
}

function wgslType(glslType: string): string {
  return GLSL_TO_WGSL_TYPE[glslType] ?? glslType
}

function wgslNumber(raw: string, isFloat: boolean, isUint: boolean): string {
  if (isUint) return raw.replace(/[uU]$/, '') + 'u'
  if (isFloat) {
    let s = raw.replace(/[fF]$/, '')
    if (s.startsWith('.')) s = '0' + s
    if (s.endsWith('.')) s = s + '0'
    return s
  }
  return raw
}

const WGSL_RESERVED_WORDS = new Set([
  'ref', 'type', 'fn', 'let', 'var', 'loop', 'override', 'ptr', 'alias', 'target', 'self',
  'continuing', 'fallthrough', 'match', 'in', 'out', 'diagnostic', 'enable', 'requires', 'const_assert'
])

function wgslIdent(name: string): string {
  return WGSL_RESERVED_WORDS.has(name) ? `rt_kw_${name}` : name
}

function isWgslFloatVec(ty: string | undefined): ty is 'vec2f' | 'vec3f' | 'vec4f' {
  return ty === 'vec2f' || ty === 'vec3f' || ty === 'vec4f'
}

const STPQ_TO_XYZW: Readonly<Record<string, string>> = { s: 'x', t: 'y', p: 'z', q: 'w' }

function mapWgslSwizzle(prop: string): string {
  if (prop.length >= 1 && prop.length <= 4 && /^[stpq]+$/.test(prop)) {
    let out = ''
    for (let i = 0; i < prop.length; i++) out += STPQ_TO_XYZW[prop[i]]
    return out
  }
  return prop
}

function isSwizzle(prop: string): boolean {
  if (prop.length < 2 || prop.length > 4) return false
  return /^[xyzw]+$/.test(prop) || /^[rgba]+$/.test(prop) || /^[stpq]+$/.test(prop)
}

class WgslEmitter {
  private readonly reflection: ShaderReflection
  private readonly funcParams = new Map<string, readonly FuncParam[]>()
  private readonly funcReturns = new Map<string, string>()
  private readonly structFields = new Map<string, Map<string, string>>()
  private readonly customUniformMap = new Map<string, ShaderUniformInfo>()
  private readonly ptrVars = new Set<string>()
  private readonly globalTypes = new Map<string, string>()
  private readonly scopeTypes: Map<string, string>[] = []
  private readonly preStmtsStack: string[][] = []
  private inMain = false
  private tempCounter = 0
  private needsModF = false
  private needsMod2 = false
  private needsMod3 = false
  private needsMod4 = false
  private needsSampleScene = false
  private needsMat2Diag = false
  private needsMat3Diag = false
  private needsMat4Diag = false

  constructor(program: GlslProgram, reflection: ShaderReflection) {
    this.reflection = reflection
    for (const u of reflection.customUniforms) {
      this.customUniformMap.set(u.name, u)
    }
    for (const decl of program.decls) {
      if (decl.kind === 'struct') {
        const fmap = new Map<string, string>()
        for (const f of decl.fields) fmap.set(f.name, wgslType(f.typeName))
        this.structFields.set(decl.name, fmap)
      } else if (decl.kind === 'func') {
        this.funcParams.set(decl.name, decl.params)
        this.funcReturns.set(decl.name, wgslType(decl.returnType))
      } else if (decl.kind === 'globalVar') {
        for (const d of decl.declarators) this.globalTypes.set(d.name, wgslType(decl.typeName))
      }
    }
  }

  private pushScope(): void { this.scopeTypes.push(new Map()) }
  private popScope(): void { this.scopeTypes.pop() }
  private declareLocal(name: string, ty: string): void {
    const top = this.scopeTypes[this.scopeTypes.length - 1]
    if (top) top.set(name, ty)
  }
  private lookupLocalType(name: string): string | undefined {
    for (let i = this.scopeTypes.length - 1; i >= 0; i--) {
      const t = this.scopeTypes[i].get(name)
      if (t !== undefined) return t
    }
    return undefined
  }
  private hasLocal(name: string): boolean {
    return this.lookupLocalType(name) !== undefined
  }

  private inferType(expr: GlslExpr): string | undefined {
    switch (expr.kind) {
      case 'number':
        return expr.isUint ? 'u32' : expr.isFloat ? 'f32' : 'i32'
      case 'bool':
        return 'bool'
      case 'ident': {
        const local = this.lookupLocalType(expr.name)
        if (local) return local
        if (expr.name === 'gl_FragCoord') return 'vec4f'
        if (expr.name === 'uResolution') return 'vec2f'
        if (expr.name === 'iResolution') return this.reflection.iResolutionComponents === 2 ? 'vec2f' : 'vec3f'
        if (expr.name === 'uTime' || expr.name === 'iTime') return 'f32'
        if (expr.name === 'uSunDir' || expr.name === 'uCameraPos' || expr.name === 'uCameraDir') return 'vec3f'
        const custom = this.customUniformMap.get(expr.name)
        if (custom) return wgslType(custom.type)
        return this.globalTypes.get(expr.name)
      }
      case 'unary':
        return expr.op === '!' ? 'bool' : this.inferType(expr.expr)
      case 'binary': {
        if (expr.op === '==' || expr.op === '!=' || expr.op === '<' || expr.op === '<=' ||
            expr.op === '>' || expr.op === '>=' || expr.op === '&&' || expr.op === '||') {
          return 'bool'
        }
        const lt = this.inferType(expr.left)
        const rt = this.inferType(expr.right)
        if (expr.op === '*') {
          if (lt === 'mat2x2f' && rt === 'vec2f') return 'vec2f'
          if (lt === 'mat3x3f' && rt === 'vec3f') return 'vec3f'
          if (lt === 'mat4x4f' && rt === 'vec4f') return 'vec4f'
        }
        if (isWgslFloatVec(lt)) return lt
        if (isWgslFloatVec(rt)) return rt
        return lt ?? rt
      }
      case 'assign':
        return this.inferType(expr.left)
      case 'ternary':
        return this.inferType(expr.thenExpr) ?? this.inferType(expr.elseExpr)
      case 'member': {
        const objTy = this.inferType(expr.object)
        if (objTy && this.structFields.has(objTy)) {
          return this.structFields.get(objTy)?.get(expr.property)
        }
        const len = expr.property.length
        if (len === 1) return objTy?.endsWith('i') ? 'i32' : objTy?.endsWith('u') ? 'u32' : 'f32'
        if (len === 2) return 'vec2f'
        if (len === 3) return 'vec3f'
        if (len === 4) return 'vec4f'
        return undefined
      }
      case 'index': {
        const objTy = this.inferType(expr.object)
        if (objTy === 'mat2x2f') return 'vec2f'
        if (objTy === 'mat3x3f') return 'vec3f'
        if (objTy === 'mat4x4f') return 'vec4f'
        if (isWgslFloatVec(objTy)) return 'f32'
        return undefined
      }
      case 'call': {
        const mapped = GLSL_TO_WGSL_TYPE[expr.callee]
        if (mapped) return mapped
        if (this.structFields.has(expr.callee)) return expr.callee
        if (expr.callee === 'texture') return 'vec4f'
        if (expr.callee === 'dot' || expr.callee === 'length' || expr.callee === 'distance' || expr.callee === 'determinant') return 'f32'
        if (expr.callee === 'cross') return 'vec3f'
        if (expr.callee === 'any' || expr.callee === 'all') return 'bool'
        const fnRet = this.funcReturns.get(expr.callee)
        if (fnRet) return fnRet
        if (expr.args.length > 0) {
          for (const a of expr.args) {
            const at = this.inferType(a)
            if (isWgslFloatVec(at)) return at
          }
          return this.inferType(expr.args[0])
        }
        return undefined
      }
    }
  }

  private promoteToVec(expr: GlslExpr, targetVec: 'vec2f' | 'vec3f' | 'vec4f'): string {
    const ty = this.inferType(expr)
    const rendered = this.emitExpr(expr)
    if (ty === targetVec) return rendered
    if (ty === 'f32' || ty === 'i32' || ty === 'u32' || expr.kind === 'number') {
      return `${targetVec}(${rendered})`
    }
    return rendered
  }

  emit(program: GlslProgram): CompiledShaderResult {
    const bodyLines: string[] = []
    for (const decl of program.decls) {
      if (decl.kind === 'uniform' || decl.kind === 'io') continue
      if (decl.kind === 'struct') {
        bodyLines.push(`struct ${wgslIdent(decl.name)} {`)
        for (const f of decl.fields) {
          const ty = f.arraySize ? `array<${wgslType(f.typeName)}, ${this.emitExpr(f.arraySize)}>` : wgslType(f.typeName)
          bodyLines.push(`  ${wgslIdent(f.name)}: ${ty},`)
        }
        bodyLines.push('}')
        continue
      }
      if (decl.kind === 'globalVar') {
        for (const d of decl.declarators) {
          const baseTy = wgslType(decl.typeName)
          const ty = d.arraySize ? `array<${baseTy}, ${this.emitExpr(d.arraySize)}>` : baseTy
          const init = d.init ? ` = ${this.emitExpr(d.init)}` : ''
          const name = wgslIdent(d.name)
          if (decl.isConst && d.init) {
            bodyLines.push(`const ${name}: ${ty}${init};`)
          } else {
            bodyLines.push(`var<private> ${name}: ${ty}${init};`)
          }
        }
        continue
      }
      if (decl.kind === 'func') {
        if (!decl.body) continue
        if (decl.name === 'main') {
          bodyLines.push(this.emitMain(decl.body))
        } else {
          bodyLines.push(this.emitFunc(decl))
        }
      }
    }

    const header: string[] = [
      'struct RtUniforms {',
      '  uResolution: vec2f,',
      '  uTime: f32,',
      '  _pad0: f32,',
      '  uSunDir: vec4f,',
      '  uCameraPos: vec4f,',
      '  uCameraDir: vec4f,'
    ]
    for (const u of this.reflection.customUniforms) {
      if (u.type === 'sampler2D') continue
      header.push(`  ${wgslIdent(u.name)}: vec4f,`)
    }
    header.push('}')
    header.push('@group(0) @binding(0) var<uniform> rt_u: RtUniforms;')
    if (this.needsSampleScene) {
      header.push('@group(0) @binding(1) var rt_sceneTex: texture_2d<f32>;')
      header.push('@group(0) @binding(2) var rt_sceneSamp: sampler;')
    }

    header.push(
      '',
      '@vertex fn vsMain(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4f {',
      '  let x = f32((vid & 1u) << 2u) - 1.0;',
      '  let y = f32((vid & 2u) << 1u) - 1.0;',
      '  return vec4f(x, y, 1.0, 1.0);',
      '}'
    )

    const helpers: string[] = []
    if (this.needsSampleScene) {
      helpers.push('fn rt_sample_scene(uv: vec2f) -> vec4f { return textureSampleLevel(rt_sceneTex, rt_sceneSamp, vec2f(uv.x, 1.0 - uv.y), 0.0); }')
    }
    if (this.needsModF) helpers.push('fn rt_mod_f(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }')
    if (this.needsMod2) helpers.push('fn rt_mod_2(x: vec2f, y: vec2f) -> vec2f { return x - y * floor(x / y); }')
    if (this.needsMod3) helpers.push('fn rt_mod_3(x: vec3f, y: vec3f) -> vec3f { return x - y * floor(x / y); }')
    if (this.needsMod4) helpers.push('fn rt_mod_4(x: vec4f, y: vec4f) -> vec4f { return x - y * floor(x / y); }')
    if (this.needsMat2Diag) {
      helpers.push('fn rt_mat2_diag(s: f32) -> mat2x2f { return mat2x2f(s, 0.0, 0.0, s); }')
    }
    if (this.needsMat3Diag) {
      helpers.push('fn rt_mat3_diag(s: f32) -> mat3x3f { return mat3x3f(s, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, s); }')
    }
    if (this.needsMat4Diag) {
      helpers.push('fn rt_mat4_diag(s: f32) -> mat4x4f { return mat4x4f(s, 0.0, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, 0.0, s, 0.0, 0.0, 0.0, 0.0, s); }')
    }

    const code = [
      header.join('\n'),
      helpers.length > 0 ? '\n' + helpers.join('\n') : '',
      '\n' + bodyLines.join('\n\n'),
      ''
    ].join('')

    return {
      target: 'wgsl',
      vertex: code,
      fragment: code,
      code,
      reflection: this.reflection
    }
  }

  private emitFunc(decl: Extract<TopLevelDecl, { kind: 'func' }>): string {
    this.ptrVars.clear()
    this.pushScope()
    this.inMain = false
    const params: string[] = []
    const localCopies: string[] = []
    for (const p of decl.params) {
      const baseTy = wgslType(p.typeName)
      const ty = p.arraySize ? `array<${baseTy}, ${this.emitExpr(p.arraySize)}>` : baseTy
      const pname = wgslIdent(p.name)
      this.declareLocal(p.name, baseTy)
      if (p.qualifier === 'out' || p.qualifier === 'inout') {
        this.ptrVars.add(p.name)
        params.push(`${pname}: ptr<function, ${ty}>`)
      } else {
        params.push(`rt_p_${pname}: ${ty}`)
        localCopies.push(`  var ${pname}: ${ty} = rt_p_${pname};`)
      }
    }
    const ret = decl.returnType === 'void' ? '' : ` -> ${wgslType(decl.returnType)}`
    const body = (decl.body ?? []).map(s => this.emitStmt(s, '  ')).join('\n')
    const out = `fn ${wgslIdent(decl.name)}(${params.join(', ')})${ret} {\n${localCopies.length ? localCopies.join('\n') + '\n' : ''}${body}\n}`
    this.popScope()
    this.ptrVars.clear()
    return out
  }

  private emitMain(body: GlslStmt[]): string {
    this.ptrVars.clear()
    this.pushScope()
    this.inMain = true
    const outVar = wgslIdent(this.reflection.outputVar)
    this.declareLocal(this.reflection.outputVar, 'vec4f')
    const lines = [
      `@fragment fn fsMain(@builtin(position) rt_fragPos: vec4f) -> @location(0) vec4f {`,
      `  let rt_fragCoord = vec4f(rt_fragPos.x, rt_u.uResolution.y - rt_fragPos.y, rt_fragPos.z, rt_fragPos.w);`,
      `  var ${outVar}: vec4f = vec4f(0.0, 0.0, 0.0, 1.0);`
    ]
    for (const s of body) lines.push(this.emitStmt(s, '  '))
    lines.push(`  return ${outVar};`)
    lines.push('}')
    this.inMain = false
    this.popScope()
    return lines.join('\n')
  }

  private capturePreStmts<T>(fn: () => T): { value: T; pre: string[] } {
    const bucket: string[] = []
    this.preStmtsStack.push(bucket)
    try {
      const value = fn()
      return { value, pre: bucket }
    } finally {
      this.preStmtsStack.pop()
    }
  }

  private addPreStmt(line: string): void {
    const top = this.preStmtsStack[this.preStmtsStack.length - 1]
    if (top) top.push(line)
  }

  private incDecStmt(target: string, op: string, ty: string | undefined): string {
    const assignOp = op === '++' ? '+=' : '-='
    if (ty === 'f32') return `${target} ${assignOp} 1.0`
    if (ty === 'u32') return `${target} ${assignOp} 1u`
    if (isWgslFloatVec(ty)) return `${target} ${assignOp} ${ty}(1.0)`
    if (ty === 'vec2i' || ty === 'vec3i' || ty === 'vec4i') return `${target} ${assignOp} ${ty}(1)`
    if (ty === 'vec2u' || ty === 'vec3u' || ty === 'vec4u') return `${target} ${assignOp} ${ty}(1u)`
    return `${target} ${assignOp} 1`
  }

  private flattenCommaExpr(expr: GlslExpr): GlslExpr[] {
    if (expr.kind === 'binary' && expr.op === ',') {
      return [...this.flattenCommaExpr(expr.left), ...this.flattenCommaExpr(expr.right)]
    }
    return [expr]
  }

  private emitStmt(stmt: GlslStmt, indent: string): string {
    switch (stmt.kind) {
      case 'empty':
        return ''
      case 'block': {
        this.pushScope()
        const inner = stmt.stmts.map(s => this.emitStmt(s, indent + '  ')).join('\n')
        this.popScope()
        return `${indent}{\n${inner}\n${indent}}`
      }
      case 'var': {
        const lines: string[] = []
        const baseTy = wgslType(stmt.typeName)
        for (const d of stmt.declarators) {
          const { value: arrExpr, pre: arrPre } = this.capturePreStmts(() => d.arraySize ? this.emitExpr(d.arraySize) : '')
          const { value: initExpr, pre: initPre } = this.capturePreStmts(() => d.init ? this.emitExpr(d.init) : '')
          this.declareLocal(d.name, baseTy)
          for (const p of arrPre) lines.push(`${indent}${p}`)
          for (const p of initPre) lines.push(`${indent}${p}`)
          const ty = d.arraySize ? `array<${baseTy}, ${arrExpr}>` : baseTy
          const kw = stmt.isConst && d.init ? 'let' : 'var'
          const init = d.init ? ` = ${initExpr}` : ''
          lines.push(`${indent}${kw} ${wgslIdent(d.name)}: ${ty}${init};`)
        }
        return lines.join('\n')
      }
      case 'if': {
        const { value: condStr, pre } = this.capturePreStmts(() => this.emitExpr(stmt.cond))
        const thenStr = stmt.thenBranch.kind === 'block'
          ? this.emitStmt(stmt.thenBranch, indent)
          : `${indent}{\n${this.emitStmt(stmt.thenBranch, indent + '  ')}\n${indent}}`
        let res = `${indent}if (${condStr}) ${thenStr.trimStart()}`
        if (stmt.elseBranch) {
          if (stmt.elseBranch.kind === 'block') {
            const elseStr = this.emitStmt(stmt.elseBranch, indent)
            res += ` else ${elseStr.trimStart()}`
          } else if (stmt.elseBranch.kind === 'if') {
            const elseStr = this.emitStmt(stmt.elseBranch, indent)
            if (elseStr.trimStart().startsWith('if (')) {
              res += ` else ${elseStr.trimStart()}`
            } else {
              const indented = elseStr.split('\n').map(l => '  ' + l).join('\n')
              res += ` else {\n${indented}\n${indent}}`
            }
          } else {
            res += ` else {\n${this.emitStmt(stmt.elseBranch, indent + '  ')}\n${indent}}`
          }
        }
        if (pre.length > 0) {
          return [...pre.map(p => `${indent}${p}`), res].join('\n')
        }
        return res
      }
      case 'for': {
        this.pushScope()
        const hoistedInitLines: string[] = []
        let initStr = ''
        if (stmt.init) {
          if (stmt.init.kind === 'var') {
            if (stmt.init.declarators.length > 1) {
              hoistedInitLines.push(...this.emitStmt(stmt.init, '').split('\n').filter(Boolean))
            } else {
              const d = stmt.init.declarators[0]
              const baseTy = wgslType(stmt.init.typeName)
              const { value: arrExpr, pre: arrPre } = this.capturePreStmts(() => d.arraySize ? this.emitExpr(d.arraySize) : '')
              const { value: initExpr, pre: initPre } = this.capturePreStmts(() => d.init ? this.emitExpr(d.init) : '')
              this.declareLocal(d.name, baseTy)
              const ty = d.arraySize ? `array<${baseTy}, ${arrExpr}>` : baseTy
              const kw = stmt.init.isConst && d.init ? 'let' : 'var'
              const declLine = `${kw} ${wgslIdent(d.name)}: ${ty}${d.init ? ` = ${initExpr}` : ''}`
              const allPre = [...arrPre, ...initPre]
              if (allPre.length > 0) {
                hoistedInitLines.push(...allPre, `${declLine};`)
              } else {
                initStr = declLine
              }
            }
          } else if (stmt.init.kind === 'binary' && stmt.init.op === ',') {
            for (const part of this.flattenCommaExpr(stmt.init)) {
              const { value, pre } = this.capturePreStmts(() => this.emitExprStmt(part))
              hoistedInitLines.push(...pre, `${value};`)
            }
          } else {
            const initExpr = stmt.init
            const { value, pre } = this.capturePreStmts(() => this.emitExprStmt(initExpr))
            if (pre.length > 0) {
              hoistedInitLines.push(...pre, `${value};`)
            } else {
              initStr = value
            }
          }
        }

        const { value: condStr, pre: condPre } = this.capturePreStmts(() => stmt.cond ? this.emitExpr(stmt.cond) : '')
        const stepParts = stmt.step ? this.flattenCommaExpr(stmt.step) : []
        const multiStep = stepParts.length > 1
        let stepStr = ''
        const stepStmts: string[] = []
        if (multiStep) {
          for (const part of stepParts) {
            const { value, pre } = this.capturePreStmts(() => this.emitForStep(part))
            stepStmts.push(...pre, `${value};`)
          }
        } else if (stmt.step) {
          const stepExpr = stmt.step
          const { value, pre } = this.capturePreStmts(() => this.emitForStep(stepExpr))
          if (pre.length > 0) {
            stepStmts.push(...pre, `${value};`)
          } else {
            stepStr = value
          }
        }

        if (stepStmts.length > 0 && initStr) {
          hoistedInitLines.push(`${initStr};`)
          initStr = ''
        }
        const loopIndent = hoistedInitLines.length > 0 ? indent + '  ' : indent

        let loopCode: string
        if (stepStmts.length > 0) {
          // Use WGSL `loop { ... continuing { ... } }` when step requires multiple statements
          const innerBody = stmt.body.kind === 'block'
            ? stmt.body.stmts.map(s => this.emitStmt(s, loopIndent + '  ')).filter(Boolean)
            : [this.emitStmt(stmt.body, loopIndent + '  ')].filter(Boolean)
          const condLines = stmt.cond
            ? [...condPre.map(p => `${loopIndent}  ${p}`), `${loopIndent}  if (!(${condStr})) { break; }`]
            : []
          const contLines = stepStmts.map(s => `${loopIndent}    ${s}`)
          loopCode = `${loopIndent}loop {\n${[...condLines, ...innerBody].join('\n')}\n${loopIndent}  continuing {\n${contLines.join('\n')}\n${loopIndent}  }\n${loopIndent}}`
        } else if (condPre.length > 0) {
          const innerBody = stmt.body.kind === 'block'
            ? stmt.body.stmts.map(s => this.emitStmt(s, loopIndent + '  ')).filter(Boolean)
            : [this.emitStmt(stmt.body, loopIndent + '  ')].filter(Boolean)
          const condLines = [...condPre.map(p => `${loopIndent}  ${p}`), `${loopIndent}  if (!(${condStr})) { break; }`]
          loopCode = `${loopIndent}for (${initStr}; ; ${stepStr}) {\n${[...condLines, ...innerBody].join('\n')}\n${loopIndent}}`
        } else {
          const bodyStr = stmt.body.kind === 'block'
            ? this.emitStmt(stmt.body, loopIndent)
            : `${loopIndent}{\n${this.emitStmt(stmt.body, loopIndent + '  ')}\n${loopIndent}}`
          loopCode = `${loopIndent}for (${initStr}; ${condStr}; ${stepStr}) ${bodyStr.trimStart()}`
        }

        this.popScope()
        if (hoistedInitLines.length > 0) {
          const hoisted = hoistedInitLines.map(l => `${loopIndent}${l}`).join('\n')
          return `${indent}{\n${hoisted}\n${loopCode}\n${indent}}`
        }
        return loopCode
      }
      case 'while': {
        const { value: condStr, pre } = this.capturePreStmts(() => this.emitExpr(stmt.cond))
        if (pre.length > 0) {
          let inner: string[]
          if (stmt.body.kind === 'block') {
            this.pushScope()
            inner = stmt.body.stmts.map(s => this.emitStmt(s, indent + '  ')).filter(Boolean)
            this.popScope()
          } else {
            inner = [this.emitStmt(stmt.body, indent + '  ')].filter(Boolean)
          }
          const condLines = [...pre.map(p => `${indent}  ${p}`), `${indent}  if (!(${condStr})) { break; }`]
          return `${indent}loop {\n${[...condLines, ...inner].join('\n')}\n${indent}}`
        }
        const bodyStr = stmt.body.kind === 'block'
          ? this.emitStmt(stmt.body, indent)
          : `${indent}{\n${this.emitStmt(stmt.body, indent + '  ')}\n${indent}}`
        return `${indent}while (${condStr}) ${bodyStr.trimStart()}`
      }
      case 'doWhile': {
        const inner = stmt.body.kind === 'block'
          ? stmt.body.stmts.map(s => this.emitStmt(s, indent + '  ')).join('\n')
          : this.emitStmt(stmt.body, indent + '  ')
        const { value: condStr, pre } = this.capturePreStmts(() => this.emitExpr(stmt.cond))
        const preLines = pre.length > 0 ? pre.map(p => `${indent}  ${p}`).join('\n') + '\n' : ''
        return `${indent}loop {\n${inner}\n${preLines}${indent}  if (!(${condStr})) { break; }\n${indent}}`
      }
      case 'switch': {
        const { value: switchExpr, pre } = this.capturePreStmts(() => this.emitExpr(stmt.expr))
        const lines = [...pre.map(p => `${indent}${p}`), `${indent}switch (${switchExpr}) {`]
        let hasDefault = false
        for (const c of stmt.cases) {
          if (!c.test) hasDefault = true
          const head = c.test ? `case ${this.emitExpr(c.test)}:` : 'default:'
          lines.push(`${indent}  ${head} {`)
          for (const s of c.stmts) {
            if (s.kind === 'break') continue
            lines.push(this.emitStmt(s, indent + '    '))
          }
          lines.push(`${indent}  }`)
        }
        if (!hasDefault) lines.push(`${indent}  default: {}`)
        lines.push(`${indent}}`)
        return lines.join('\n')
      }
      case 'return':
        if (stmt.expr) {
          const retExpr = stmt.expr
          const { value, pre } = this.capturePreStmts(() => this.emitExpr(retExpr))
          const lines = pre.map(p => `${indent}${p}`)
          lines.push(`${indent}return ${value};`)
          return lines.join('\n')
        }
        return this.inMain
          ? `${indent}return ${wgslIdent(this.reflection.outputVar)};`
          : `${indent}return;`
      case 'break':
        return `${indent}break;`
      case 'continue':
        return `${indent}continue;`
      case 'discard':
        return `${indent}discard;`
      case 'expr': {
        // Desugar multi-component swizzle assignment (e.g. `p.xz = mat2(...) * p.xz;` or `p.xz *= rot(a);`) which WGSL forbids
        if (stmt.expr.kind === 'assign' && stmt.expr.left.kind === 'member' && isSwizzle(stmt.expr.left.property)) {
          const leftObjTy = this.inferType(stmt.expr.left.object)
          if (!(leftObjTy && this.structFields.has(leftObjTy))) {
            const leftObj = stmt.expr.left.object
            const rhsNode = stmt.expr.right
            const { value: obj, pre: objPre } = this.capturePreStmts(() => this.emitExpr(leftObj))
            const swiz = mapWgslSwizzle(stmt.expr.left.property)
            const rhsTy = this.inferType(rhsNode)
            const { value: rhsExpr, pre: rhsPre } = this.capturePreStmts(() => this.emitExpr(rhsNode))
            const tmp = `rt_sw_${++this.tempCounter}`
            const comps = ['x', 'y', 'z', 'w']
            const preLines = [...objPre, ...rhsPre].map(p => `${indent}${p}`)
            if (stmt.expr.op === '*=' && rhsTy?.startsWith('mat')) {
              const outLines = [...preLines, `${indent}let ${tmp} = (${obj}.${swiz} * ${rhsExpr});`]
              for (let i = 0; i < swiz.length; i++) {
                outLines.push(`${indent}${obj}.${swiz[i]} = ${tmp}.${comps[i]};`)
              }
              return outLines.join('\n')
            }
            const rhsScalar = rhsTy === 'f32' || rhsTy === 'i32' || rhsTy === 'u32' || stmt.expr.right.kind === 'number'
            const outLines = [...preLines, `${indent}let ${tmp} = ${rhsExpr};`]
            for (let i = 0; i < swiz.length; i++) {
              const rhsRef = rhsScalar ? tmp : `${tmp}.${comps[i]}`
              outLines.push(`${indent}${obj}.${swiz[i]} ${stmt.expr.op} ${rhsRef};`)
            }
            return outLines.join('\n')
          }
        }
        if (stmt.expr.kind === 'binary' && stmt.expr.op === ',') {
          const lines: string[] = []
          for (const part of this.flattenCommaExpr(stmt.expr)) {
            const { value, pre } = this.capturePreStmts(() => this.emitExprStmt(part))
            for (const p of pre) lines.push(`${indent}${p}`)
            lines.push(`${indent}${value};`)
          }
          return lines.join('\n')
        }
        const { value, pre } = this.capturePreStmts(() => this.emitExprStmt(stmt.expr))
        const lines = pre.map(p => `${indent}${p}`)
        lines.push(`${indent}${value};`)
        return lines.join('\n')
      }
    }
  }

  private emitForStep(expr: GlslExpr): string {
    if (expr.kind === 'unary' && (expr.op === '++' || expr.op === '--')) {
      const target = this.emitExpr(expr.expr)
      return this.incDecStmt(target, expr.op, this.inferType(expr.expr))
    }
    return this.emitExpr(expr)
  }

  private emitExprStmt(expr: GlslExpr): string {
    if (expr.kind === 'unary' && (expr.op === '++' || expr.op === '--')) {
      const target = this.emitExpr(expr.expr)
      return this.incDecStmt(target, expr.op, this.inferType(expr.expr))
    }
    return this.emitExpr(expr)
  }

  private emitIdent(name: string): string {
    if (this.hasLocal(name)) {
      const safe = wgslIdent(name)
      return this.ptrVars.has(name) ? `(*${safe})` : safe
    }
    if (name === 'gl_FragCoord') return 'rt_fragCoord'
    if (name === 'uResolution') return 'rt_u.uResolution'
    if (name === 'iResolution') {
      return this.reflection.iResolutionComponents === 2 ? 'rt_u.uResolution' : 'vec3f(rt_u.uResolution, 1.0)'
    }
    if (name === 'uTime' || name === 'iTime') return 'rt_u.uTime'
    if (name === 'uSunDir') return 'rt_u.uSunDir.xyz'
    if (name === 'uCameraPos') return 'rt_u.uCameraPos.xyz'
    if (name === 'uCameraDir') return 'rt_u.uCameraDir.xyz'
    const custom = this.customUniformMap.get(name)
    if (custom) {
      const field = wgslIdent(name)
      if (custom.type === 'float') return `rt_u.${field}.x`
      if (custom.type === 'int') return `i32(rt_u.${field}.x)`
      if (custom.type === 'vec2') return `rt_u.${field}.xy`
      if (custom.type === 'vec3') return `rt_u.${field}.xyz`
      if (custom.type === 'vec4') return `rt_u.${field}`
    }
    return wgslIdent(name)
  }

  private emitExpr(expr: GlslExpr): string {
    switch (expr.kind) {
      case 'ident':
        return this.emitIdent(expr.name)
      case 'number':
        return wgslNumber(expr.raw, expr.isFloat, expr.isUint)
      case 'bool':
        return expr.value ? 'true' : 'false'
      case 'unary':
        if (expr.op === '++' || expr.op === '--') {
          const target = this.emitExpr(expr.expr)
          const step = this.incDecStmt(target, expr.op, this.inferType(expr.expr))
          const tmp = `rt_inc_${++this.tempCounter}`
          if (expr.prefix) {
            this.addPreStmt(`${step};`)
            this.addPreStmt(`let ${tmp} = ${target};`)
            return tmp
          }
          this.addPreStmt(`let ${tmp} = ${target};`)
          this.addPreStmt(`${step};`)
          return tmp
        }
        if (expr.prefix) return `(${expr.op}${this.emitExpr(expr.expr)})`
        return `(${this.emitExpr(expr.expr)}${expr.op})`
      case 'binary': {
        // WGSL forbids vec + scalar / vec - scalar (requires splatting scalar to vecN)
        if (expr.op === '+' || expr.op === '-') {
          const lt = this.inferType(expr.left)
          const rt = this.inferType(expr.right)
          if (isWgslFloatVec(lt) && !isWgslFloatVec(rt)) {
            return `(${this.emitExpr(expr.left)} ${expr.op} ${this.promoteToVec(expr.right, lt)})`
          }
          if (isWgslFloatVec(rt) && !isWgslFloatVec(lt)) {
            return `(${this.promoteToVec(expr.left, rt)} ${expr.op} ${this.emitExpr(expr.right)})`
          }
        }
        return `(${this.emitExpr(expr.left)} ${expr.op} ${this.emitExpr(expr.right)})`
      }
      case 'assign': {
        if (expr.op === '+=' || expr.op === '-=') {
          const lt = this.inferType(expr.left)
          if (isWgslFloatVec(lt)) {
            return `${this.emitExpr(expr.left)} ${expr.op} ${this.promoteToVec(expr.right, lt)}`
          }
        }
        return `${this.emitExpr(expr.left)} ${expr.op} ${this.emitExpr(expr.right)}`
      }
      case 'ternary':
        // WGSL select(falseVal, trueVal, condition)
        return `select(${this.emitExpr(expr.elseExpr)}, ${this.emitExpr(expr.thenExpr)}, ${this.emitExpr(expr.cond)})`
      case 'member': {
        const objTy = this.inferType(expr.object)
        const prop = objTy && this.structFields.has(objTy)
          ? wgslIdent(expr.property)
          : (objTy === undefined || objTy.startsWith('vec') ? mapWgslSwizzle(expr.property) : wgslIdent(expr.property))
        return `${this.emitExpr(expr.object)}.${prop}`
      }
      case 'index':
        return `${this.emitExpr(expr.object)}[${this.emitExpr(expr.index)}]`
      case 'call':
        return this.emitCall(expr)
    }
  }

  private emitCall(expr: Extract<GlslExpr, { kind: 'call' }>): string {
    const { callee, args, arrayCtor } = expr
    if (arrayCtor) {
      return `array<${wgslType(callee)}, ${args.length}>(${args.map(a => this.emitExpr(a)).join(', ')})`
    }

    // texture(uScene, uv) -> rt_sample_scene(uv) (single uv eval + uniform-control-flow safe)
    if (callee === 'texture' && args.length >= 2) {
      this.needsSampleScene = true
      return `rt_sample_scene(${this.emitExpr(args[1])})`
    }

    // mod(x, y) -> typed rt_mod_* helper (single evaluation of both arguments)
    if (callee === 'mod' && args.length === 2) {
      const lt = this.inferType(args[0])
      if (lt === 'vec2f') {
        this.needsMod2 = true
        return `rt_mod_2(${this.emitExpr(args[0])}, ${this.promoteToVec(args[1], 'vec2f')})`
      }
      if (lt === 'vec3f') {
        this.needsMod3 = true
        return `rt_mod_3(${this.emitExpr(args[0])}, ${this.promoteToVec(args[1], 'vec3f')})`
      }
      if (lt === 'vec4f') {
        this.needsMod4 = true
        return `rt_mod_4(${this.emitExpr(args[0])}, ${this.promoteToVec(args[1], 'vec4f')})`
      }
      this.needsModF = true
      return `rt_mod_f(${this.emitExpr(args[0])}, ${this.emitExpr(args[1])})`
    }

    // Vector-scalar built-ins where WGSL requires matching vector types
    if ((callee === 'min' || callee === 'max' || callee === 'step' || callee === 'pow') && args.length === 2) {
      const t0 = this.inferType(args[0])
      const t1 = this.inferType(args[1])
      const vecTy = isWgslFloatVec(t0) ? t0 : isWgslFloatVec(t1) ? t1 : undefined
      if (vecTy) {
        return `${callee}(${this.promoteToVec(args[0], vecTy)}, ${this.promoteToVec(args[1], vecTy)})`
      }
    }
    if ((callee === 'clamp' || callee === 'smoothstep') && args.length === 3) {
      const t0 = this.inferType(args[0])
      const t1 = this.inferType(args[1])
      const t2 = this.inferType(args[2])
      const vecTy = isWgslFloatVec(t0) ? t0 : isWgslFloatVec(t1) ? t1 : isWgslFloatVec(t2) ? t2 : undefined
      if (vecTy) {
        return `${callee}(${this.promoteToVec(args[0], vecTy)}, ${this.promoteToVec(args[1], vecTy)}, ${this.promoteToVec(args[2], vecTy)})`
      }
    }

    // atan(y, x) vs atan(x)
    if (callee === 'atan') {
      if (args.length === 2) {
        return `atan2(${this.emitExpr(args[0])}, ${this.emitExpr(args[1])})`
      }
      return `atan(${args.map(a => this.emitExpr(a)).join(', ')})`
    }

    // Relational vector built-ins
    if (callee === 'lessThan' && args.length === 2) return `(${this.emitExpr(args[0])} < ${this.emitExpr(args[1])})`
    if (callee === 'lessThanEqual' && args.length === 2) return `(${this.emitExpr(args[0])} <= ${this.emitExpr(args[1])})`
    if (callee === 'greaterThan' && args.length === 2) return `(${this.emitExpr(args[0])} > ${this.emitExpr(args[1])})`
    if (callee === 'greaterThanEqual' && args.length === 2) return `(${this.emitExpr(args[0])} >= ${this.emitExpr(args[1])})`
    if (callee === 'equal' && args.length === 2) return `(${this.emitExpr(args[0])} == ${this.emitExpr(args[1])})`
    if (callee === 'notEqual' && args.length === 2) return `(${this.emitExpr(args[0])} != ${this.emitExpr(args[1])})`

    // Matrix diagonal constructors: mat2(s), mat3(s), mat4(s) (only when arg is scalar, not mat truncation)
    if (callee === 'mat2' && args.length === 1 && !this.inferType(args[0])?.startsWith('mat')) {
      this.needsMat2Diag = true
      return `rt_mat2_diag(${this.emitExpr(args[0])})`
    }
    if (callee === 'mat3' && args.length === 1 && !this.inferType(args[0])?.startsWith('mat')) {
      this.needsMat3Diag = true
      return `rt_mat3_diag(${this.emitExpr(args[0])})`
    }
    if (callee === 'mat4' && args.length === 1 && !this.inferType(args[0])?.startsWith('mat')) {
      this.needsMat4Diag = true
      return `rt_mat4_diag(${this.emitExpr(args[0])})`
    }

    // Scalar/vector/matrix type constructors
    const mappedType = GLSL_TO_WGSL_TYPE[callee]
    if (mappedType) {
      return `${mappedType}(${args.map(a => this.emitExpr(a)).join(', ')})`
    }

    // Built-in function renames
    const renamed = WGSL_BUILTIN_RENAMES[callee]
    if (renamed) {
      return `${renamed}(${args.map(a => this.emitExpr(a)).join(', ')})`
    }

    // User function call (handle out/inout -> &arg)
    const sig = this.funcParams.get(callee)
    const renderedArgs = args.map((arg, idx) => {
      const param = sig?.[idx]
      if (param && (param.qualifier === 'out' || param.qualifier === 'inout')) {
        if (arg.kind === 'ident' && this.ptrVars.has(arg.name)) {
          return wgslIdent(arg.name)
        }
        return `&${this.emitExpr(arg)}`
      }
      return this.emitExpr(arg)
    })
    return `${wgslIdent(callee)}(${renderedArgs.join(', ')})`
  }
}

// --- Godot 4 `.gdshader` Emitter ---

function rewriteGodotOutputVar(body: string, outputVar: string, structNames: ReadonlySet<string>): string {
  const fragMatch = /\bvoid\s+fragment\s*\(\s*\)\s*\{/.exec(body)
  if (!fragMatch) return body
  const openBrace = fragMatch.index + fragMatch[0].length - 1
  let depth = 0
  let closeBrace = -1
  for (let i = openBrace; i < body.length; i++) {
    if (body[i] === '{') depth++
    else if (body[i] === '}') {
      depth--
      if (depth === 0) { closeBrace = i; break }
    }
  }
  if (closeBrace < 0) return body

  const inner = body.slice(openBrace + 1, closeBrace)
  const scopeStack: Set<string>[] = [new Set()]
  const isShadowed = () => scopeStack.some(s => s.has(outputVar))
  let out = ''
  let i = 0
  const n = inner.length
  let atStmtStart = true
  let inDecl = false
  let expectDeclName = false
  let declParenDepth = 0
  let declBracketDepth = 0
  let prevNonWsChar = '{'
  let prevKeyword = ''
  // Track `for (...)` header/body scopes so loop-header declarations (e.g. `for (int fragColor = 0; ...)`)
  // do not leak shadowing past the end of the `for` statement.
  const forFrames: { state: 'header' | 'awaitBody' | 'block' | 'stmt'; parenDepth: number; braceDepth: number }[] = []

  const popEndedForFrames = () => {
    while (forFrames.length > 0) {
      const top = forFrames[forFrames.length - 1]
      if (top.state === 'stmt' && top.parenDepth === 0 && top.braceDepth === 0) {
        forFrames.pop()
        if (scopeStack.length > 1) scopeStack.pop()
      } else {
        break
      }
    }
  }

  while (i < n) {
    const ch = inner[i]
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      out += ch
      i++
      continue
    }
    if (ch === '{') {
      if (forFrames.length > 0 && forFrames[forFrames.length - 1].state === 'awaitBody') {
        forFrames[forFrames.length - 1].state = 'block'
        forFrames[forFrames.length - 1].braceDepth = 1
      } else {
        for (const f of forFrames) if (f.state === 'block' || f.state === 'stmt') f.braceDepth++
        scopeStack.push(new Set())
      }
      atStmtStart = true
      inDecl = false
      expectDeclName = false
      prevKeyword = ''
      prevNonWsChar = '{'
      out += ch
      i++
      continue
    }
    if (ch === '}') {
      let poppedForBlock = false
      if (forFrames.length > 0 && forFrames[forFrames.length - 1].state === 'block') {
        forFrames[forFrames.length - 1].braceDepth--
        if (forFrames[forFrames.length - 1].braceDepth === 0) {
          forFrames.pop()
          poppedForBlock = true
          if (scopeStack.length > 1) scopeStack.pop()
        }
      }
      if (!poppedForBlock) {
        for (const f of forFrames) if (f.state === 'block' || f.state === 'stmt') f.braceDepth--
        if (scopeStack.length > 1) scopeStack.pop()
      }
      popEndedForFrames()
      atStmtStart = true
      inDecl = false
      expectDeclName = false
      prevKeyword = ''
      prevNonWsChar = '}'
      out += ch
      i++
      continue
    }
    if (ch === ';') {
      if (forFrames.length > 0 && forFrames[forFrames.length - 1].state === 'awaitBody') {
        forFrames.pop()
        if (scopeStack.length > 1) scopeStack.pop()
      }
      popEndedForFrames()
      atStmtStart = true
      inDecl = false
      expectDeclName = false
      declParenDepth = 0
      declBracketDepth = 0
      prevKeyword = ''
      prevNonWsChar = ';'
      out += ch
      i++
      continue
    }
    if (ch === '(') {
      if (inDecl) declParenDepth++
      if (prevKeyword === 'for') {
        scopeStack.push(new Set())
        forFrames.push({ state: 'header', parenDepth: 1, braceDepth: 0 })
        atStmtStart = true
      } else if (forFrames.length > 0) {
        const top = forFrames[forFrames.length - 1]
        if (top.state === 'header') top.parenDepth++
        else if (top.state === 'awaitBody') { top.state = 'stmt'; top.parenDepth = 1 }
        else if (top.state === 'stmt') top.parenDepth++
      }
      prevKeyword = ''
      prevNonWsChar = '('
      out += ch
      i++
      continue
    }
    if (ch === ')') {
      if (inDecl && declParenDepth > 0) declParenDepth--
      if (forFrames.length > 0) {
        const top = forFrames[forFrames.length - 1]
        if (top.state === 'header') {
          top.parenDepth--
          if (top.parenDepth === 0) {
            top.state = 'awaitBody'
            atStmtStart = true
            inDecl = false
            expectDeclName = false
          }
        } else if (top.state === 'stmt' && top.parenDepth > 0) {
          top.parenDepth--
        }
      }
      prevKeyword = ''
      prevNonWsChar = ')'
      out += ch
      i++
      continue
    }
    if (ch === '[') {
      if (inDecl) declBracketDepth++
      prevKeyword = ''
      prevNonWsChar = '['
      out += ch
      i++
      continue
    }
    if (ch === ']') {
      if (inDecl && declBracketDepth > 0) declBracketDepth--
      prevKeyword = ''
      prevNonWsChar = ']'
      out += ch
      i++
      continue
    }
    if (ch === ',') {
      if (inDecl && declParenDepth === 0 && declBracketDepth === 0) expectDeclName = true
      prevKeyword = ''
      prevNonWsChar = ','
      out += ch
      i++
      continue
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i
      i++
      while (i < n && /[A-Za-z0-9_]/.test(inner[i])) i++
      const ident = inner.slice(start, i)
      let look = i
      while (look < n && (inner[look] === ' ' || inner[look] === '\t' || inner[look] === '\r' || inner[look] === '\n')) look++
      const nextChar = look < n ? inner[look] : ''

      if (atStmtStart && (ident === 'const' || PRECISION_QUALIFIERS.has(ident))) {
        out += ident
        prevNonWsChar = ident[ident.length - 1]
        continue
      }
      if (atStmtStart && (BUILTIN_TYPES.has(ident) || structNames.has(ident)) &&
          ((nextChar >= 'A' && nextChar <= 'Z') || (nextChar >= 'a' && nextChar <= 'z') || nextChar === '_')) {
        inDecl = true
        expectDeclName = true
        declParenDepth = 0
        declBracketDepth = 0
        atStmtStart = false
        prevKeyword = ''
        prevNonWsChar = ident[ident.length - 1]
        out += ident
        continue
      }

      atStmtStart = false
      prevKeyword = ident
      if (inDecl && expectDeclName && declParenDepth === 0 && declBracketDepth === 0) {
        expectDeclName = false
        if (ident === outputVar) scopeStack[scopeStack.length - 1].add(outputVar)
        out += ident
      } else if (ident === outputVar && prevNonWsChar !== '.' && nextChar !== '(' && !isShadowed()) {
        out += 'COLOR'
      } else {
        out += ident
      }
      prevNonWsChar = ident[ident.length - 1]
      continue
    }
    atStmtStart = false
    prevKeyword = ''
    prevNonWsChar = ch
    out += ch
    i++
  }

  return body.slice(0, openBrace + 1) + out + body.slice(closeBrace)
}

function emitGodotShader(composedSource: string, program: GlslProgram, reflection: ShaderReflection): CompiledShaderResult {
  const header: string[] = ['shader_type canvas_item;']
  for (const u of reflection.customUniforms) {
    if (u.type === 'sampler2D') {
      header.push(`uniform sampler2D ${u.name};`)
    } else {
      header.push(`uniform ${u.type} ${u.name};`)
    }
  }
  if (reflection.usesSunDir) header.push('uniform vec3 uSunDir = vec3(-0.48, 0.8, 0.36);')
  if (reflection.usesCameraPos) header.push('uniform vec3 uCameraPos = vec3(0.0, 0.0, 5.0);')
  if (reflection.usesCameraDir) header.push('uniform vec3 uCameraDir = vec3(0.0, 0.0, -1.0);')
  if (reflection.usesScene) {
    header.push('uniform sampler2D uScene : hint_screen_texture, filter_linear_mipmap;')
    header.push('vec4 rt_sample_scene(vec2 uv) { return texture(uScene, vec2(uv.x, 1.0 - uv.y)); }')
  }

  const structNames = new Set<string>()
  for (const decl of program.decls) {
    if (decl.kind === 'struct') structNames.add(decl.name)
  }

  // Strip GLSL ES 3.00 uniform/out declarations (with optional precision/layout qualifiers), rewrite main() -> fragment()
  let body = composedSource
    .replace(/^\s*(?:layout\s*\([^)]*\)\s*)?out\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+[A-Za-z_][A-Za-z0-9_]*\s*;\s*$/gm, '')
    .replace(/^\s*(?:layout\s*\([^)]*\)\s*)?uniform\s+(?:(?:lowp|mediump|highp)\s+)?[A-Za-z_][A-Za-z0-9_]*\s+[A-Za-z_][A-Za-z0-9_]*\s*;\s*$/gm, '')
    .replace(/\buTime\b|\biTime\b/g, 'TIME')
    .replace(/\buResolution\b/g, '(1.0 / SCREEN_PIXEL_SIZE)')
    .replace(/\biResolution\b/g, reflection.iResolutionComponents === 2 ? '(1.0 / SCREEN_PIXEL_SIZE)' : 'vec3(1.0 / SCREEN_PIXEL_SIZE, 1.0)')
    .replace(/\bgl_FragCoord\b/g, 'vec4(FRAGCOORD.x, (1.0 / SCREEN_PIXEL_SIZE.y) - FRAGCOORD.y, FRAGCOORD.z, FRAGCOORD.w)')
    .replace(/\bvoid\s+main\s*\(\s*(?:void)?\s*\)(?=\s*\{)/, 'void fragment()')

  body = rewriteGodotOutputVar(body, reflection.outputVar, structNames)

  if (reflection.usesScene) {
    body = body.replace(/\btexture\s*\(\s*uScene\s*,/g, 'rt_sample_scene(')
  }

  const code = header.join('\n') + '\n\n' + body.trim() + '\n'
  return {
    target: 'gdshader',
    vertex: '',
    fragment: code,
    code,
    reflection
  }
}

// ---------------------------------------------------------------------------
// 7. Public API
// ---------------------------------------------------------------------------

export function reflectGlslShader(
  sources: string | readonly string[],
  options: TranspileOptions = {}
): ShaderReflection {
  const mode = options.mode ?? 'backdrop'
  const composed = composeGlslSources(sources)
  const tokens = tokenize(composed)
  const program = new GlslParser(tokens).parseProgram()
  return reflectProgram(program, mode)
}

export function transpileGlslShader(
  sources: string | readonly string[],
  target: ShaderTarget,
  options: TranspileOptions = {}
): CompiledShaderResult {
  const mode = options.mode ?? 'backdrop'
  const composed = composeGlslSources(sources)
  const tokens = tokenize(composed)
  const program = new GlslParser(tokens).parseProgram()
  const reflection = reflectProgram(program, mode)

  if (target === 'glsl') return emitGlsl(composed, program, reflection)
  if (target === 'wgsl') return new WgslEmitter(program, reflection).emit(program)
  if (target === 'gdshader') return emitGodotShader(composed, program, reflection)
  throw new GlslTranspileError(`Unknown shader target: ${String(target)}`)
}
