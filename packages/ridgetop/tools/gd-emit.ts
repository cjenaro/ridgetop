import ts from 'typescript'
import type { ExportAlias, ModuleAnalysis, ModuleImportBinding } from './gd-analysis.ts'
import {
  containsOwnThis,
  gdString,
  isAssignmentOp,
  safeIdent,
  unwrapTs
} from './gd-analysis.ts'

export interface HoistFrame {
  readonly indent: string
  readonly lines: string[]
}

export interface LoopBoundary {
  readonly kind: 'loop' | 'switch' | 'label_block'
  readonly labels: readonly string[]
  breakFlag: string | null
  contFlag: string | null
  readonly propBreaks: Set<LoopBoundary>
  readonly propConts: Set<LoopBoundary>
}

/** Explicit mutable emission state threaded through all expression and statement emitters. */
export interface GdEmitContext {
  readonly boxedVars: ReadonlySet<string>
  readonly topFuncs: ReadonlySet<string>
  readonly topVars: ReadonlySet<string>
  readonly exportAliases: readonly ExportAlias[]
  readonly importedBindings: ReadonlyMap<string, ModuleImportBinding>
  readonly scopeStack: Map<string, string>[]
  readonly funcUsedStack: Set<string>[]
  readonly hoistStack: HoistFrame[]
  readonly thisStack: string[]
  readonly switchContStack: (string | null)[]
  readonly loopStack: LoopBoundary[]
  pendingLabels: string[]
  tempCounter: number
}

export function createEmitContext(analysis: ModuleAnalysis): GdEmitContext {
  return {
    boxedVars: analysis.boxedVars,
    topFuncs: analysis.topFuncs,
    topVars: analysis.topVars,
    exportAliases: analysis.exportAliases,
    importedBindings: analysis.importedBindings,
    scopeStack: [],
    funcUsedStack: [],
    hoistStack: [],
    thisStack: ['self'],
    switchContStack: [],
    loopStack: [],
    pendingLabels: [],
    tempCounter: 0
  }
}

const BUILTIN_METHODS: ReadonlySet<string> = new Set([
  'map', 'flatMap', 'filter', 'some', 'every', 'find', 'findIndex', 'forEach', 'reduce',
  'slice', 'subarray', 'set', 'at', 'entries', 'includes', 'indexOf', 'lastIndexOf',
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'join', 'concat', 'flat', 'fill',
  'toFixed', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase',
  'startsWith', 'endsWith', 'split', 'padStart', 'padEnd', 'repeat', 'replace', 'replaceAll',
  'charCodeAt', 'charAt', 'substring'
])

const HOST_UNDEFINED_GLOBALS: ReadonlySet<string> = new Set([
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'location', 'history',
  'screen', 'visualViewport', 'matchMedia', 'getComputedStyle', 'process',
  'AbortController', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver',
  'AudioContext', 'webkitAudioContext', 'Image', 'OffscreenCanvas', 'HTMLCanvasElement', 'HTMLElement',
  'Element', 'Event', 'PointerEvent', 'KeyboardEvent', 'MouseEvent'
])

function nextTemp(ctx: GdEmitContext, prefix = '_t'): string {
  return `${prefix}${++ctx.tempCounter}`
}

function consumePendingLabels(ctx: GdEmitContext): string[] {
  const labels = ctx.pendingLabels
  ctx.pendingLabels = []
  return labels
}

function pushLoopBoundary(ctx: GdEmitContext, kind: LoopBoundary['kind'], labels: readonly string[]): LoopBoundary {
  const boundary: LoopBoundary = {
    kind,
    labels,
    breakFlag: null,
    contFlag: null,
    propBreaks: new Set(),
    propConts: new Set()
  }
  ctx.loopStack.push(boundary)
  return boundary
}

function emitBoundaryPrelude(boundary: LoopBoundary, indent: string): string[] {
  const out: string[] = []
  if (boundary.breakFlag) out.push(`${indent}var ${boundary.breakFlag} := false`)
  if (boundary.contFlag) out.push(`${indent}var ${boundary.contFlag} := false`)
  return out
}

function emitLoopPostChecks(ctx: GdEmitContext, boundary: LoopBoundary, indent: string): string[] {
  const out: string[] = []
  const parent = ctx.loopStack[ctx.loopStack.length - 1]
  for (const target of boundary.propBreaks) {
    if (!target.breakFlag) continue
    out.push(`${indent}if ${target.breakFlag}:`)
    if (parent === target) {
      out.push(`${indent}\t${target.breakFlag} = false`)
      out.push(`${indent}\tbreak`)
    } else {
      out.push(`${indent}\tbreak`)
    }
  }
  for (const target of boundary.propConts) {
    if (!target.contFlag) continue
    out.push(`${indent}if ${target.contFlag}:`)
    if (parent === target) {
      out.push(`${indent}\t${target.contFlag} = false`)
      out.push(`${indent}\tcontinue`)
    } else {
      out.push(`${indent}\tbreak`)
    }
  }
  return out
}

function emitJump(ctx: GdEmitContext, kind: 'break' | 'continue', label: string | undefined, indent: string): string[] {
  const topIdx = ctx.loopStack.length - 1
  let targetIdx = -1
  for (let i = topIdx; i >= 0; i--) {
    const b = ctx.loopStack[i]
    if (label) {
      if (b.labels.includes(label) && (kind === 'break' || b.kind === 'loop')) {
        targetIdx = i
        break
      }
    } else if (kind === 'break') {
      if (b.kind === 'loop' || b.kind === 'switch') {
        targetIdx = i
        break
      }
    } else {
      if (b.kind === 'loop') {
        targetIdx = i
        break
      }
    }
  }
  if (targetIdx < 0 || targetIdx === topIdx) {
    return [`${indent}${kind}`]
  }
  const target = ctx.loopStack[targetIdx]
  if (kind === 'break') {
    if (!target.breakFlag) target.breakFlag = nextTemp(ctx, '_lbrk')
    for (let k = targetIdx + 1; k <= topIdx; k++) ctx.loopStack[k].propBreaks.add(target)
    return [`${indent}${target.breakFlag} = true`, `${indent}break`]
  }
  if (!target.contFlag) target.contFlag = nextTemp(ctx, '_lcnt')
  for (let k = targetIdx + 1; k <= topIdx; k++) ctx.loopStack[k].propConts.add(target)
  return [`${indent}${target.contFlag} = true`, `${indent}break`]
}

function makeHoistFrame(indent: string): HoistFrame {
  return { indent, lines: [] }
}

function currentHoist(ctx: GdEmitContext): HoistFrame | undefined {
  return ctx.hoistStack[ctx.hoistStack.length - 1]
}

function pushFuncScope(ctx: GdEmitContext, isNested = false): void {
  ctx.scopeStack.push(new Map())
  const parentUsed = isNested && ctx.funcUsedStack.length ? ctx.funcUsedStack[ctx.funcUsedStack.length - 1] : null
  const base = parentUsed ? new Set(parentUsed) : new Set([...ctx.topVars, ...ctx.topFuncs].map(safeIdent))
  ctx.funcUsedStack.push(base)
}

function popFuncScope(ctx: GdEmitContext): void {
  ctx.scopeStack.pop()
  ctx.funcUsedStack.pop()
}

function pushBlockScope(ctx: GdEmitContext): void {
  ctx.scopeStack.push(new Map())
}

function popBlockScope(ctx: GdEmitContext): void {
  ctx.scopeStack.pop()
}

function withHoist(ctx: GdEmitContext, indent: string, fn: () => string[]): string[] {
  const frame = makeHoistFrame(indent)
  ctx.hoistStack.push(frame)
  try {
    const emitted = fn()
    return [...frame.lines, ...emitted]
  } finally {
    ctx.hoistStack.pop()
  }
}

function declareLocal(ctx: GdEmitContext, raw: string): string {
  const base = safeIdent(raw)
  const used = ctx.funcUsedStack[ctx.funcUsedStack.length - 1]
  if (!used) return base
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}_${suffix++}`
  }
  used.add(candidate)
  const topScope = ctx.scopeStack[ctx.scopeStack.length - 1]
  if (topScope) topScope.set(raw, candidate)
  return candidate
}

function resolveLocal(ctx: GdEmitContext, raw: string): { id: string; isLocal: boolean } {
  for (let i = ctx.scopeStack.length - 1; i >= 0; i--) {
    const hit = ctx.scopeStack[i].get(raw)
    if (hit) return { id: hit, isLocal: true }
  }
  return { id: safeIdent(raw), isLocal: false }
}

function varRef(ctx: GdEmitContext, name: string): string {
  const { id, isLocal } = resolveLocal(ctx, name)
  return isLocal && ctx.boxedVars.has(name) ? `${id}[0]` : id
}

function formatList(open: string, items: string[], close: string, spacePad = false): string {
  if (!items.length) return `${open}${close}`
  return spacePad ? `${open} ${items.join(', ')} ${close}` : `${open}${items.join(', ')}${close}`
}

function propKeyExpr(ctx: GdEmitContext, name: ts.PropertyName, indent: string): string {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return gdString(name.text)
  if (ts.isComputedPropertyName(name)) return `RT.norm_key(${emitExpr(ctx, name.expression, indent)})`
  return '""'
}

function emitBindingDecls(ctx: GdEmitContext, name: ts.BindingName, rhsExpr: string, indent: string, isModuleTop: boolean): string[] {
  const lines: string[] = []
  if (ts.isIdentifier(name)) {
    const raw = name.text
    const id = isModuleTop ? safeIdent(raw) : declareLocal(ctx, raw)
    const val = !isModuleTop && ctx.boxedVars.has(raw) ? `[${rhsExpr}]` : rhsExpr
    lines.push(isModuleTop ? `${indent}${id} = ${val}` : `${indent}var ${id} = ${val}`)
    return lines
  }
  const tmp = nextTemp(ctx, '_d')
  lines.push(`${indent}var ${tmp} = ${rhsExpr}`)
  if (ts.isObjectBindingPattern(name)) {
    const excludedKeys: string[] = []
    for (const el of name.elements) {
      if (!ts.isBindingElement(el)) continue
      if (el.dotDotDotToken) {
        const restAccess = `RT.omit_dict(${tmp}, ${formatList('[', excludedKeys, ']')})`
        lines.push(...emitBindingDecls(ctx, el.name, restAccess, indent, isModuleTop))
        continue
      }
      const keyExpr = el.propertyName
        ? propKeyExpr(ctx, el.propertyName, indent)
        : gdString(ts.isIdentifier(el.name) ? el.name.text : '')
      excludedKeys.push(keyExpr)
      let access = `RT.get_prop(${tmp}, ${keyExpr})`
      if (el.initializer) {
        const defExpr = emitExpr(ctx, el.initializer, indent)
        const checkTmp = nextTemp(ctx, '_opt')
        lines.push(`${indent}var ${checkTmp} = ${access}`)
        access = `(${defExpr} if ${checkTmp} == null else ${checkTmp})`
      }
      lines.push(...emitBindingDecls(ctx, el.name, access, indent, isModuleTop))
    }
  } else if (ts.isArrayBindingPattern(name)) {
    for (const [idx, el] of name.elements.entries()) {
      if (ts.isOmittedExpression(el)) continue
      if (el.dotDotDotToken) {
        lines.push(...emitBindingDecls(ctx, el.name, `RT.slice(${tmp}, ${idx})`, indent, isModuleTop))
        continue
      }
      let access = `RT.get_prop(${tmp}, ${idx})`
      if (el.initializer) {
        const defExpr = emitExpr(ctx, el.initializer, indent)
        const checkTmp = nextTemp(ctx, '_opt')
        lines.push(`${indent}var ${checkTmp} = ${access}`)
        access = `(${defExpr} if ${checkTmp} == null else ${checkTmp})`
      }
      lines.push(...emitBindingDecls(ctx, el.name, access, indent, isModuleTop))
    }
  }
  return lines
}

function emitParams(ctx: GdEmitContext, params: readonly ts.ParameterDeclaration[], bodyIndent: string): { sig: string; prelude: string[] } {
  const sigParts: string[] = []
  const prelude: string[] = []
  for (const p of params) {
    if (p.dotDotDotToken) {
      const restSlots: string[] = []
      for (let r = 0; r < 8; r++) {
        const slot = nextTemp(ctx, '_r')
        sigParts.push(`${slot} = RT.UNDEF`)
        restSlots.push(slot)
      }
      const packed = `RT.pack_rest([${restSlots.join(', ')}])`
      prelude.push(...withHoist(ctx, bodyIndent, () => emitBindingDecls(ctx, p.name, packed, bodyIndent, false)))
      continue
    }
    if (ts.isIdentifier(p.name) && !ctx.boxedVars.has(p.name.text)) {
      const id = declareLocal(ctx, p.name.text)
      const initializer = p.initializer
      if (initializer) {
        const tmp = nextTemp(ctx, '_p')
        sigParts.push(`${tmp} = null`)
        prelude.push(...withHoist(ctx, bodyIndent, () => {
          const defVal = emitExpr(ctx, initializer, bodyIndent)
          return [`${bodyIndent}var ${id} = ((${defVal}) if ${tmp} == null else ${tmp})`]
        }))
      } else {
        sigParts.push(`${id} = null`)
      }
    } else {
      const tmp = nextTemp(ctx, '_p')
      sigParts.push(`${tmp} = null`)
      let src = tmp
      const initializer = p.initializer
      if (initializer) {
        const norm = nextTemp(ctx, '_pn')
        prelude.push(...withHoist(ctx, bodyIndent, () => {
          const defVal = emitExpr(ctx, initializer, bodyIndent)
          return [`${bodyIndent}var ${norm} = ((${defVal}) if ${tmp} == null else ${tmp})`]
        }))
        src = norm
      }
      prelude.push(...withHoist(ctx, bodyIndent, () => emitBindingDecls(ctx, p.name, src, bodyIndent, false)))
    }
  }
  return { sig: sigParts.join(', '), prelude }
}

function emitLambda(ctx: GdEmitContext, params: readonly ts.ParameterDeclaration[], body: ts.ConciseBody | undefined): string {
  const hoist = currentHoist(ctx)
  const hostIndent = hoist ? hoist.indent : '\t'
  const innerIndent = hostIndent + '\t'
  pushFuncScope(ctx, true)
  const savedLoopStack = ctx.loopStack.splice(0)
  const savedPendingLabels = ctx.pendingLabels
  ctx.pendingLabels = []
  try {
    const { sig, prelude } = emitParams(ctx, params, innerIndent)
    let bodyLines: string[]
    if (!body) {
      return `(func(${sig}): return null)`
    } else if (!ts.isBlock(body)) {
      const exprFrame = makeHoistFrame(innerIndent)
      ctx.hoistStack.push(exprFrame)
      const exprText = emitExpr(ctx, body, innerIndent)
      ctx.hoistStack.pop()
      if (!prelude.length && !exprFrame.lines.length && !exprText.includes('\n')) {
        return `(func(${sig}): return ${exprText})`
      }
      bodyLines = [...prelude, ...exprFrame.lines, `${innerIndent}return ${exprText}`]
    } else {
      const stmts = emitBlockStatements(ctx, body.statements, innerIndent)
      if (!prelude.length && !stmts.length) return `(func(${sig}): pass)`
      bodyLines = [...prelude, ...stmts]
    }
    const fnName = nextTemp(ctx, '_fn')
    const def = `${hostIndent}var ${fnName} = func(${sig}):\n${bodyLines.join('\n')}`
    if (hoist) {
      hoist.lines.push(def)
      return fnName
    }
    return `func(${sig}):\n${bodyLines.join('\n')}`
  } finally {
    ctx.loopStack.length = 0
    ctx.loopStack.push(...savedLoopStack)
    ctx.pendingLabels = savedPendingLabels
    popFuncScope(ctx)
  }
}

export function emitExpr(ctx: GdEmitContext, raw: ts.Expression, indent: string, isCallee = false): string {
  const node = unwrapTs(raw)

  if (ts.isNumericLiteral(node)) {
    const text = node.text
    return text.startsWith('.') ? '0' + text : text
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return gdString(node.text)
  }
  if (ts.isTemplateExpression(node)) {
    const parts: string[] = []
    if (node.head.text) parts.push(gdString(node.head.text))
    for (const span of node.templateSpans) {
      parts.push(`RT.js_str(${emitExpr(ctx, span.expression, indent)})`)
      if (span.literal.text) parts.push(gdString(span.literal.text))
    }
    return parts.length ? `(${parts.join(' + ')})` : '""'
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false'
  if (node.kind === ts.SyntaxKind.NullKeyword) return 'null'
  if (node.kind === ts.SyntaxKind.ThisKeyword) return ctx.thisStack[ctx.thisStack.length - 1]
  if (ts.isIdentifier(node)) {
    if (node.text === 'undefined') return 'null'
    if (node.text === 'Infinity') return 'INF'
    if (node.text === 'NaN') return 'NAN'
    const local = resolveLocal(ctx, node.text)
    if (!local.isLocal && !isCallee) {
      if (node.text === 'globalThis') return '{}'
      if (node.text === 'Boolean') return 'Callable(RT, "truthy")'
      if (node.text === 'Number') return 'Callable(RT, "num")'
      if (node.text === 'String') return 'Callable(RT, "js_str")'
      if (node.text === 'parseFloat') return 'Callable(RT, "parse_float")'
      if (node.text === 'parseInt') return 'Callable(RT, "parse_int")'
      if (ctx.topFuncs.has(node.text)) {
        return `Callable(self, ${gdString(safeIdent(node.text))})`
      }
      if (!ctx.topVars.has(node.text) && HOST_UNDEFINED_GLOBALS.has(node.text)) {
        return 'null'
      }
    }
    if (!local.isLocal && isCallee && !ctx.topFuncs.has(node.text) && !ctx.topVars.has(node.text) && HOST_UNDEFINED_GLOBALS.has(node.text)) {
      return 'null'
    }
    return varRef(ctx, node.text)
  }
  if (ts.isParenthesizedExpression(node)) {
    return `(${emitExpr(ctx, node.expression, indent)})`
  }
  if (ts.isRegularExpressionLiteral(node)) {
    const raw = node.text
    const lastSlash = raw.lastIndexOf('/')
    const pat = lastSlash > 0 ? raw.slice(1, lastSlash) : raw
    const flags = lastSlash > 0 ? raw.slice(lastSlash + 1) : ''
    return `RT.make_regex(${gdString(pat)}, ${gdString(flags)})`
  }
  if (ts.isTypeOfExpression(node)) {
    const inner = unwrapTs(node.expression)
    if (ts.isIdentifier(inner)) {
      const id = inner.text
      const local = resolveLocal(ctx, id)
      if (!local.isLocal && !ctx.topVars.has(id) && !ctx.topFuncs.has(id)) {
        if (id === 'undefined') return '"undefined"'
        if (id === 'Boolean' || id === 'Number' || id === 'String' || id === 'Array' || id === 'Object' || id === 'Date' ||
            id === 'Map' || id === 'Set' || id === 'WeakMap' || id === 'Error' || id === 'RangeError' || id === 'TypeError' ||
            id === 'parseFloat' || id === 'parseInt' || id === 'isNaN' || id === 'isFinite') {
          return '"function"'
        }
        if (id === 'Math' || id === 'JSON' || id === 'Reflect' || id === 'console' || id === 'globalThis' || id === 'performance') {
          return '"object"'
        }
        return '"undefined"'
      }
    }
    return `RT.type_of(${emitExpr(ctx, node.expression, indent)})`
  }
  if (ts.isArrayLiteralExpression(node)) {
    const itemIndent = indent + '\t'
    const hasSpread = node.elements.some(el => ts.isSpreadElement(el))
    if (!hasSpread) {
      const items = node.elements.map(el => emitExpr(ctx, el, itemIndent))
      return formatList('[', items, ']')
    }
    const parts = node.elements.map(el => ts.isSpreadElement(el) ? emitExpr(ctx, el.expression, itemIndent) : `[${emitExpr(ctx, el, itemIndent)}]`)
    return `RT.spread_arr(${formatList('[', parts, ']')})`
  }
  if (ts.isObjectLiteralExpression(node)) {
    const itemIndent = indent + '\t'
    const hoist = currentHoist(ctx)
    const needsSelfObj = Boolean(hoist && node.properties.some(prop =>
      (ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop)) && prop.body && containsOwnThis(prop.body)
    ))
    if (needsSelfObj && hoist) {
      const objVar = nextTemp(ctx, '_obj')
      hoist.lines.push(`${hoist.indent}var ${objVar}: Dictionary = {}`)
      ctx.thisStack.push(objVar)
      try {
        for (const prop of node.properties) {
          if (ts.isSpreadAssignment(prop)) {
            hoist.lines.push(`${hoist.indent}RT.assign(${objVar}, [${emitExpr(ctx, prop.expression, hoist.indent)}])`)
          } else if (ts.isPropertyAssignment(prop)) {
            const key = propKeyExpr(ctx, prop.name, hoist.indent)
            hoist.lines.push(`${hoist.indent}${objVar}[${key}] = ${emitExpr(ctx, prop.initializer, hoist.indent)}`)
          } else if (ts.isShorthandPropertyAssignment(prop)) {
            hoist.lines.push(`${hoist.indent}${objVar}[${gdString(prop.name.text)}] = ${varRef(ctx, prop.name.text)}`)
          } else if (ts.isMethodDeclaration(prop)) {
            const key = propKeyExpr(ctx, prop.name, hoist.indent)
            hoist.lines.push(`${hoist.indent}${objVar}[${key}] = ${emitLambda(ctx, prop.parameters, prop.body)}`)
          } else if (ts.isGetAccessorDeclaration(prop)) {
            const key = propKeyExpr(ctx, prop.name, hoist.indent)
            hoist.lines.push(`${hoist.indent}${objVar}[${key}] = { "__rt_getter": ${emitLambda(ctx, [], prop.body)} }`)
          }
        }
      } finally {
        ctx.thisStack.pop()
      }
      return objVar
    }
    const hasSpread = node.properties.some(p => ts.isSpreadAssignment(p))
    if (!hasSpread) {
      const pairs: string[] = []
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop)) {
          const key = propKeyExpr(ctx, prop.name, itemIndent)
          pairs.push(`${key}: ${emitExpr(ctx, prop.initializer, itemIndent)}`)
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          pairs.push(`${gdString(prop.name.text)}: ${varRef(ctx, prop.name.text)}`)
        } else if (ts.isMethodDeclaration(prop)) {
          const key = propKeyExpr(ctx, prop.name, itemIndent)
          pairs.push(`${key}: ${emitLambda(ctx, prop.parameters, prop.body)}`)
        } else if (ts.isGetAccessorDeclaration(prop)) {
          const key = propKeyExpr(ctx, prop.name, itemIndent)
          pairs.push(`${key}: { "__rt_getter": ${emitLambda(ctx, [], prop.body)} }`)
        }
      }
      return formatList('{', pairs, '}', true)
    }
    const chunks: string[] = []
    let currentPairs: string[] = []
    const flush = () => {
      if (currentPairs.length) {
        chunks.push(formatList('{', currentPairs, '}', true))
        currentPairs = []
      }
    }
    for (const prop of node.properties) {
      if (ts.isSpreadAssignment(prop)) {
        flush()
        chunks.push(emitExpr(ctx, prop.expression, itemIndent))
      } else if (ts.isPropertyAssignment(prop)) {
        currentPairs.push(`${propKeyExpr(ctx, prop.name, itemIndent)}: ${emitExpr(ctx, prop.initializer, itemIndent)}`)
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        currentPairs.push(`${gdString(prop.name.text)}: ${varRef(ctx, prop.name.text)}`)
      } else if (ts.isMethodDeclaration(prop)) {
        currentPairs.push(`${propKeyExpr(ctx, prop.name, itemIndent)}: ${emitLambda(ctx, prop.parameters, prop.body)}`)
      } else if (ts.isGetAccessorDeclaration(prop)) {
        currentPairs.push(`${propKeyExpr(ctx, prop.name, itemIndent)}: { "__rt_getter": ${emitLambda(ctx, [], prop.body)} }`)
      }
    }
    flush()
    return `RT.spread_dict(${formatList('[', chunks, ']')})`
  }
  if (ts.isPrefixUnaryExpression(node)) {
    const op = node.operator
    if (op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken) {
      const delta: 1 | -1 = op === ts.SyntaxKind.PlusPlusToken ? 1 : -1
      const hoist = currentHoist(ctx)
      if (hoist) {
        const { lines, afterExpr } = emitUnaryMutValue(ctx, node.operand, delta, hoist.indent)
        hoist.lines.push(...lines)
        return afterExpr
      }
      const inner = emitExpr(ctx, node.operand, indent)
      return delta > 0 ? `(${inner} + 1)` : `(${inner} - 1)`
    }
    const inner = emitExpr(ctx, node.operand, indent)
    if (op === ts.SyntaxKind.ExclamationToken) return `(not RT.truthy(${inner}))`
    if (op === ts.SyntaxKind.MinusToken) {
      const unwrapped = unwrapTs(node.operand)
      if (ts.isNumericLiteral(unwrapped) && Number(unwrapped.text) !== 0) {
        return `(-(${inner}))`
      }
      return `RT.neg(${inner})`
    }
    if (op === ts.SyntaxKind.PlusToken) return `RT.num(${inner})`
    if (op === ts.SyntaxKind.TildeToken) return `(~int(${inner}))`
  }
  if (ts.isPostfixUnaryExpression(node)) {
    const delta: 1 | -1 = node.operator === ts.SyntaxKind.PlusPlusToken ? 1 : -1
    const hoist = currentHoist(ctx)
    if (hoist) {
      const { lines, beforeExpr } = emitUnaryMutValue(ctx, node.operand, delta, hoist.indent)
      hoist.lines.push(...lines)
      return beforeExpr
    }
    return emitExpr(ctx, node.operand, indent)
  }
  if (ts.isConditionalExpression(node)) {
    const hoist = currentHoist(ctx)
    if (hoist) {
      const cond = emitExpr(ctx, node.condition, hoist.indent)
      const res = nextTemp(ctx, '_tern')
      const trueFrame = makeHoistFrame(hoist.indent + '\t')
      ctx.hoistStack.push(trueFrame)
      const tExpr = emitExpr(ctx, node.whenTrue, hoist.indent + '\t')
      ctx.hoistStack.pop()
      const falseFrame = makeHoistFrame(hoist.indent + '\t')
      ctx.hoistStack.push(falseFrame)
      const fExpr = emitExpr(ctx, node.whenFalse, hoist.indent + '\t')
      ctx.hoistStack.pop()
      if (trueFrame.lines.length || falseFrame.lines.length) {
        hoist.lines.push(`${hoist.indent}var ${res} = null`)
        hoist.lines.push(`${hoist.indent}if RT.truthy(${cond}):`)
        hoist.lines.push(...trueFrame.lines, `${hoist.indent}\t${res} = ${tExpr}`)
        hoist.lines.push(`${hoist.indent}else:`)
        hoist.lines.push(...falseFrame.lines, `${hoist.indent}\t${res} = ${fExpr}`)
        return res
      }
      return `((${tExpr}) if RT.truthy(${cond}) else (${fExpr}))`
    }
    return `((${emitExpr(ctx, node.whenTrue, indent)}) if RT.truthy(${emitExpr(ctx, node.condition, indent)}) else (${emitExpr(ctx, node.whenFalse, indent)}))`
  }
  if (ts.isPropertyAccessExpression(node)) {
    const prop = node.name.text
    const target = unwrapTs(node.expression)
    if (ts.isIdentifier(target) && target.text === 'Math') {
      if (prop === 'PI') return 'PI'
      if (prop === 'E') return '2.718281828459045'
      if (prop === 'SQRT2') return '1.4142135623730951'
      if (prop === 'SQRT1_2') return '0.7071067811865476'
      if (prop === 'LN2') return '0.6931471805599453'
      if (prop === 'LN10') return '2.302585092994046'
    }
    if (ts.isIdentifier(target) && target.text === 'Number') {
      if (prop === 'isFinite') return 'Callable(RT, "is_finite_num")'
      if (prop === 'isInteger') return 'Callable(RT, "is_int")'
      if (prop === 'isSafeInteger') return 'Callable(RT, "is_safe_int")'
      if (prop === 'isNaN') return 'Callable(RT, "is_nan_num")'
      if (prop === 'parseFloat') return 'Callable(RT, "parse_float")'
      if (prop === 'parseInt') return 'Callable(RT, "parse_int")'
      if (prop === 'EPSILON') return '2.220446049250313e-16'
      if (prop === 'MAX_SAFE_INTEGER') return '9007199254740991'
      if (prop === 'MIN_SAFE_INTEGER') return '-9007199254740991'
      if (prop === 'POSITIVE_INFINITY') return 'INF'
      if (prop === 'NEGATIVE_INFINITY') return '(-INF)'
      if (prop === 'NaN') return 'NAN'
    }
    if (ts.isIdentifier(target) && target.text === 'Array') {
      if (prop === 'isArray') return 'Callable(RT, "is_array")'
    }
    if (prop === 'length') return `RT.prop_len(${emitExpr(ctx, target, indent)})`
    if (prop === 'size') return `RT.prop_size(${emitExpr(ctx, target, indent)})`
    return `RT.get_prop(${emitExpr(ctx, target, indent)}, ${gdString(prop)})`
  }
  if (ts.isElementAccessExpression(node)) {
    return `RT.get_prop(${emitExpr(ctx, node.expression, indent)}, ${emitExpr(ctx, node.argumentExpression, indent)})`
  }
  if (ts.isBinaryExpression(node)) {
    return emitBinary(ctx, node, indent)
  }
  if (ts.isCallExpression(node)) {
    return emitCall(ctx, node, indent)
  }
  if (ts.isNewExpression(node)) {
    const target = unwrapTs(node.expression)
    if (ts.isIdentifier(target)) {
      if (target.text === 'Map' || target.text === 'WeakMap') {
        const arg = node.arguments?.[0] ? emitExpr(ctx, node.arguments[0], indent) : 'null'
        return `RT.make_map(${arg})`
      }
      if (target.text === 'Set') {
        const arg = node.arguments?.[0] ? emitExpr(ctx, node.arguments[0], indent) : 'null'
        return `RT.make_set(${arg})`
      }
      if (target.text === 'RegExp') {
        const pat = node.arguments?.[0] ? emitExpr(ctx, node.arguments[0], indent) : '""'
        const flags = node.arguments?.[1] ? emitExpr(ctx, node.arguments[1], indent) : '""'
        return `RT.make_regex(${pat}, ${flags})`
      }
      if (target.text === 'Float32Array' || target.text === 'Float64Array' || target.text === 'Int32Array' || target.text === 'Uint16Array' || target.text === 'Uint32Array' || target.text === 'Uint8Array' || target.text === 'Uint8ClampedArray') {
        const arg = node.arguments?.[0] ? emitExpr(ctx, node.arguments[0], indent) : '0'
        return `RT.typed_array(${arg})`
      }
      if (target.text === 'RangeError' || target.text === 'Error' || target.text === 'TypeError') {
        const msg = node.arguments?.[0] ? emitExpr(ctx, node.arguments[0], indent) : '""'
        return `str(${msg})`
      }
    }
    return 'null'
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    return emitLambda(ctx, node.parameters, node.body)
  }
  if (ts.isDeleteExpression(node)) {
    const inner = unwrapTs(node.expression)
    if (ts.isPropertyAccessExpression(inner)) {
      return `RT.del_prop(${emitExpr(ctx, inner.expression, indent)}, ${gdString(inner.name.text)})`
    }
    if (ts.isElementAccessExpression(inner)) {
      return `RT.del_prop(${emitExpr(ctx, inner.expression, indent)}, ${emitExpr(ctx, inner.argumentExpression, indent)})`
    }
    return 'true'
  }
  return 'null'
}

function emitBinary(ctx: GdEmitContext, node: ts.BinaryExpression, indent: string): string {
  const op = node.operatorToken.kind
  const hoist = currentHoist(ctx)

  if (op === ts.SyntaxKind.CommaToken) {
    if (hoist) {
      hoist.lines.push(...emitExprStmt(ctx, node.left, hoist.indent))
      return emitExpr(ctx, node.right, hoist.indent)
    }
    return emitExpr(ctx, node.right, indent)
  }

  if (isAssignmentOp(op)) {
    if (hoist) {
      const res = emitAssignValue(ctx, node, hoist.indent)
      hoist.lines.push(...res.lines)
      return res.value
    }
    return emitExpr(ctx, node.right, indent)
  }

  // Short-circuit &&, ||, ?? evaluate LHS exactly once and only evaluate RHS on the taken branch.
  if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
    if (hoist) {
      const L = emitExpr(ctx, node.left, hoist.indent)
      const sc = nextTemp(ctx, '_sc')
      const rhsFrame = makeHoistFrame(hoist.indent + '\t')
      ctx.hoistStack.push(rhsFrame)
      const R = emitExpr(ctx, node.right, hoist.indent + '\t')
      ctx.hoistStack.pop()
      hoist.lines.push(`${hoist.indent}var ${sc} = ${L}`)
      const cond = op === ts.SyntaxKind.AmpersandAmpersandToken
        ? `RT.truthy(${sc})`
        : op === ts.SyntaxKind.BarBarToken
          ? `not RT.truthy(${sc})`
          : `${sc} == null`
      hoist.lines.push(`${hoist.indent}if ${cond}:`)
      hoist.lines.push(...rhsFrame.lines, `${hoist.indent}\t${sc} = ${R}`)
      return sc
    }
    const L = emitExpr(ctx, node.left, indent)
    const R = emitExpr(ctx, node.right, indent)
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return `((${R}) if RT.truthy(${L}) else (${L}))`
    if (op === ts.SyntaxKind.BarBarToken) return `((${L}) if RT.truthy(${L}) else (${R}))`
    return `((${R}) if (${L}) == null else (${L}))`
  }

  const L = emitExpr(ctx, node.left, indent)
  const R = emitExpr(ctx, node.right, indent)

  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return `RT.eq(${L}, ${R})`
  if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) return `(not RT.eq(${L}, ${R}))`
  if (op === ts.SyntaxKind.PlusToken) return `RT.add(${L}, ${R})`
  if (op === ts.SyntaxKind.MinusToken) return `(RT.num(${L}) - RT.num(${R}))`
  if (op === ts.SyntaxKind.AsteriskToken) return `(RT.num(${L}) * RT.num(${R}))`
  if (op === ts.SyntaxKind.SlashToken) return `(RT.num(${L}) / RT.num(${R}))`
  if (op === ts.SyntaxKind.PercentToken) return `RT.rem(${L}, ${R})`
  if (op === ts.SyntaxKind.AsteriskAsteriskToken) return `pow(RT.num(${L}), RT.num(${R}))`
  if (op === ts.SyntaxKind.LessThanToken) return `(RT.num(${L}) < RT.num(${R}))`
  if (op === ts.SyntaxKind.LessThanEqualsToken) return `(RT.num(${L}) <= RT.num(${R}))`
  if (op === ts.SyntaxKind.GreaterThanToken) return `(RT.num(${L}) > RT.num(${R}))`
  if (op === ts.SyntaxKind.GreaterThanEqualsToken) return `(RT.num(${L}) >= RT.num(${R}))`
  if (op === ts.SyntaxKind.AmpersandToken) return `(RT.i32(${L}) & RT.i32(${R}))`
  if (op === ts.SyntaxKind.BarToken) return `(RT.i32(${L}) | RT.i32(${R}))`
  if (op === ts.SyntaxKind.CaretToken) return `(RT.i32(${L}) ^ RT.i32(${R}))`
  if (op === ts.SyntaxKind.LessThanLessThanToken) return `RT.i32(RT.i32(${L}) << (RT.i32(${R}) & 31))`
  if (op === ts.SyntaxKind.GreaterThanGreaterThanToken) return `(RT.i32(${L}) >> (RT.i32(${R}) & 31))`
  if (op === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return `((RT.i32(${L}) & 0xffffffff) >> (RT.i32(${R}) & 31))`
  if (op === ts.SyntaxKind.InKeyword) return `RT.has_prop(${R}, ${L})`
  if (op === ts.SyntaxKind.InstanceOfKeyword) {
    const rhsNode = unwrapTs(node.right)
    if (ts.isIdentifier(rhsNode)) {
      if (rhsNode.text === 'Array') return `(${L} is Array)`
      if (rhsNode.text === 'Map') return `(${L} is Dictionary and (${L} as Dictionary).has("__is_map"))`
      if (rhsNode.text === 'Set') return `(${L} is Dictionary and (${L} as Dictionary).has("__is_set"))`
    }
    return 'false'
  }
  return `(${L})`
}

function emitCall(ctx: GdEmitContext, node: ts.CallExpression, indent: string): string {
  const callee = unwrapTs(node.expression)
  const hasSpread = node.arguments.some(arg => ts.isSpreadElement(arg))
  const isOptionalCall = Boolean(
    node.questionDotToken ||
    (ts.isPropertyAccessExpression(callee) && callee.questionDotToken) ||
    (ts.isElementAccessExpression(callee) && callee.questionDotToken)
  )
  const invokeFn = isOptionalCall ? 'RT.invoke_opt' : 'RT.invoke'

  const emitArgs = (useIndent: string) => {
    const argIndent = useIndent + '\t'
    const args = node.arguments.map(arg =>
      ts.isSpreadElement(arg) ? emitExpr(ctx, arg.expression, argIndent) : emitExpr(ctx, arg, argIndent)
    )
    const argsArr = hasSpread
      ? `RT.spread_arr(${formatList('[', node.arguments.map((arg, i) => ts.isSpreadElement(arg) ? args[i] : `[${args[i]}]`), ']')})`
      : formatList('[', args, ']')
    const sliceArgsArr = (startIdx: number) => {
      const tailNodes = node.arguments.slice(startIdx)
      const tailExprs = args.slice(startIdx)
      if (!tailNodes.some(arg => ts.isSpreadElement(arg))) return formatList('[', tailExprs, ']')
      return `RT.spread_arr(${formatList('[', tailNodes.map((arg, i) => ts.isSpreadElement(arg) ? tailExprs[i] : `[${tailExprs[i]}]`), ']')})`
    }
    return { args, argsArr, sliceArgsArr }
  }

  const emitGuardedCall = (checkCond: string, build: (useIndent: string) => string): string => {
    const hoist = currentHoist(ctx)
    if (hoist) {
      const resTmp = nextTemp(ctx, '_cr')
      const innerIndent = hoist.indent + '\t'
      const callFrame = makeHoistFrame(innerIndent)
      ctx.hoistStack.push(callFrame)
      const callExpr = build(innerIndent)
      ctx.hoistStack.pop()
      hoist.lines.push(`${hoist.indent}var ${resTmp} = null`)
      hoist.lines.push(`${hoist.indent}if ${checkCond}:`)
      hoist.lines.push(...callFrame.lines, `${innerIndent}${resTmp} = ${callExpr}`)
      return resTmp
    }
    return `(${build(indent)} if ${checkCond} else null)`
  }

  if (ts.isIdentifier(callee)) {
    if (callee.text === 'Number') {
      const { args } = emitArgs(indent)
      return `RT.num(${args[0] ?? '0'})`
    }
    if (callee.text === 'Boolean') {
      const { args } = emitArgs(indent)
      return `RT.truthy(${args[0] ?? 'false'})`
    }
    if (callee.text === 'String') {
      const { args } = emitArgs(indent)
      return `RT.js_str(${args[0] ?? '""'})`
    }
    if (callee.text === 'parseFloat') {
      const { args } = emitArgs(indent)
      return `RT.parse_float(${args[0] ?? '""'})`
    }
    if (callee.text === 'parseInt') {
      const { args } = emitArgs(indent)
      return `RT.parse_int(${args[0] ?? '""'}, ${args[1] ?? '10'})`
    }
    if (callee.text === 'isFinite') {
      const { args } = emitArgs(indent)
      return `RT.is_finite_num(RT.num(${args[0] ?? 'NAN'}))`
    }
    if (callee.text === 'isNaN') {
      const { args } = emitArgs(indent)
      return `RT.is_nan_num(RT.num(${args[0] ?? 'NAN'}))`
    }
    const local = resolveLocal(ctx, callee.text)
    if (!local.isLocal && !ctx.topFuncs.has(callee.text) && !ctx.topVars.has(callee.text)) {
      if (callee.text === 'setTimeout' || callee.text === 'requestAnimationFrame') {
        emitArgs(indent)
        return '0'
      }
      if (callee.text === 'clearTimeout' || callee.text === 'cancelAnimationFrame') {
        emitArgs(indent)
        return 'null'
      }
      if (HOST_UNDEFINED_GLOBALS.has(callee.text)) {
        const { argsArr } = emitArgs(indent)
        return `RT.invoke_opt(null, ${argsArr})`
      }
    }
    if (!local.isLocal && ctx.topFuncs.has(callee.text)) {
      const { args, argsArr } = emitArgs(indent)
      if (hasSpread) return `RT.invoke(Callable(self, ${gdString(safeIdent(callee.text))}), ${argsArr})`
      return `${safeIdent(callee.text)}${formatList('(', args, ')')}`
    }
    const fnExpr = varRef(ctx, callee.text)
    if (isOptionalCall) {
      const hoist = currentHoist(ctx)
      if (hoist) {
        const fnTmp = nextTemp(ctx, '_cf')
        hoist.lines.push(`${hoist.indent}var ${fnTmp} = ${fnExpr}`)
        return emitGuardedCall(`${fnTmp} is Callable`, useIndent => {
          const { argsArr } = emitArgs(useIndent)
          return `RT.invoke(${fnTmp}, ${argsArr})`
        })
      }
    }
    const { argsArr } = emitArgs(indent)
    return `${invokeFn}(${fnExpr}, ${argsArr})`
  }

  if (ts.isPropertyAccessExpression(callee)) {
    const objNode = unwrapTs(callee.expression)
    const method = callee.name.text

    // Math.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Math') {
      const { args, argsArr } = emitArgs(indent)
      if (method === 'max') return !hasSpread && args.length === 2 ? `RT.max_two(${args[0]}, ${args[1]})` : `RT.max_all(${argsArr})`
      if (method === 'min') return !hasSpread && args.length === 2 ? `RT.min_two(${args[0]}, ${args[1]})` : `RT.min_all(${argsArr})`
      if (method === 'abs') return `absf(RT.num(${args[0]}))`
      if (method === 'floor') return `floor(RT.num(${args[0]}))`
      if (method === 'ceil') return `ceil(RT.num(${args[0]}))`
      if (method === 'round') return `RT.js_round(${args[0]})`
      if (method === 'trunc') return `RT.js_trunc(${args[0]})`
      if (method === 'sqrt') return `sqrt(RT.num(${args[0]}))`
      if (method === 'sin') return `sin(RT.num(${args[0]}))`
      if (method === 'cos') return `cos(RT.num(${args[0]}))`
      if (method === 'tan') return `tan(RT.num(${args[0]}))`
      if (method === 'asin') return `asin(RT.num(${args[0]}))`
      if (method === 'acos') return `acos(RT.num(${args[0]}))`
      if (method === 'atan') return `atan(RT.num(${args[0]}))`
      if (method === 'atan2') return `atan2(RT.num(${args[0]}), RT.num(${args[1]}))`
      if (method === 'exp') return `exp(RT.num(${args[0]}))`
      if (method === 'log') return `log(RT.num(${args[0]}))`
      if (method === 'log2') return `(log(RT.num(${args[0]})) / log(2.0))`
      if (method === 'log10') return `(log(RT.num(${args[0]})) / log(10.0))`
      if (method === 'pow') return `pow(RT.num(${args[0]}), RT.num(${args[1]}))`
      if (method === 'sign') return `sign(RT.num(${args[0]}))`
      if (method === 'random') return `randf()`
      if (method === 'hypot') return `RT.hypot(${argsArr})`
      if (method === 'imul') return `RT.imul(${args[0]}, ${args[1]})`
    }

    // Number.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Number') {
      const { args } = emitArgs(indent)
      if (method === 'isFinite') return `RT.is_finite_num(${args[0]})`
      if (method === 'isInteger') return `RT.is_int(${args[0]})`
      if (method === 'isSafeInteger') return `RT.is_safe_int(${args[0]})`
      if (method === 'isNaN') return `RT.is_nan_num(${args[0]})`
      if (method === 'parseFloat') return `RT.parse_float(${args[0] ?? '""'})`
      if (method === 'parseInt') return `RT.parse_int(${args[0] ?? '""'}, ${args[1] ?? '10'})`
    }

    // String.*
    if (ts.isIdentifier(objNode) && objNode.text === 'String') {
      const { argsArr } = emitArgs(indent)
      if (method === 'fromCharCode') return `RT.from_char_code(${argsArr})`
    }

    // Date.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Date') {
      emitArgs(indent)
      if (method === 'now') return 'floor(Time.get_unix_time_from_system() * 1000.0)'
    }

    // console.*
    if (ts.isIdentifier(objNode) && objNode.text === 'console') {
      const { argsArr } = emitArgs(indent)
      if (method === 'warn') return `RT.console_warn(${argsArr})`
      if (method === 'error') return `RT.console_error(${argsArr})`
      return `RT.console_log(${argsArr})`
    }

    // JSON.*
    if (ts.isIdentifier(objNode) && objNode.text === 'JSON') {
      const { args } = emitArgs(indent)
      if (method === 'parse') return `RT.json_parse(${args[0] ?? 'null'})`
      if (method === 'stringify') return `JSON.stringify(${args[0] ?? 'null'})`
    }

    // Object.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Object') {
      const { args, sliceArgsArr } = emitArgs(indent)
      if (method === 'freeze' || method === 'seal') return args[0] ?? '{}'
      if (method === 'create') return '{}'
      if (method === 'assign') return `RT.assign(${args[0]}, ${sliceArgsArr(1)})`
      if (method === 'keys') return `RT.obj_keys(${args[0] ?? 'null'})`
      if (method === 'values') return `RT.obj_values(${args[0] ?? 'null'})`
      if (method === 'entries') return `RT.obj_entries(${args[0] ?? 'null'})`
      if (method === 'fromEntries') return `RT.from_entries(${args[0] ?? '[]'})`
      if (method === 'hasOwn') return `RT.has_prop(${args[0]}, ${args[1]})`
      if (method === 'is') return `RT.object_is(${args[0] ?? 'null'}, ${args[1] ?? 'null'})`
    }

    // Array.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Array') {
      const { args } = emitArgs(indent)
      if (method === 'isArray') return `(${args[0]} is Array)`
      if (method === 'from') return `RT.arr_from${formatList('(', [args[0], args[1] ?? 'null'], ')')}`
    }

    // Reflect.*
    if (ts.isIdentifier(objNode) && objNode.text === 'Reflect') {
      const { args } = emitArgs(indent)
      if (method === 'apply') return `RT.invoke(${args[0] ?? 'null'}, ${args[2] ?? '[]'})`
      if (method === 'get') return `RT.get_prop(${args[0] ?? 'null'}, ${args[1] ?? 'null'})`
      if (method === 'set') return `(RT.set_prop(${args[0] ?? 'null'}, ${args[1] ?? 'null'}, ${args[2] ?? 'null'}) != null or true)`
      if (method === 'deleteProperty') return `RT.del_prop(${args[0] ?? 'null'}, ${args[1] ?? 'null'})`
      if (method === 'has') return `RT.has_prop(${args[0] ?? 'null'}, ${args[1] ?? 'null'})`
      if (method === 'ownKeys') return `RT.obj_keys(${args[0] ?? 'null'})`
    }

    // performance.now()
    if (ts.isIdentifier(objNode) && objNode.text === 'performance' && method === 'now') {
      return 'float(Time.get_ticks_msec())'
    }

    // Evaluate receiver BEFORE arguments (JS evaluation order & optional-chaining short-circuit).
    const obj = emitExpr(ctx, objNode, indent)
    const hoist = currentHoist(ctx)
    const builtinMethod = BUILTIN_METHODS.has(method)

    const emitBuiltin = (o: string, useIndent: string): string => {
      const { args, argsArr, sliceArgsArr } = emitArgs(useIndent)
      if (method === 'map') return `RT.map${formatList('(', [o, args[0]], ')')}`
      if (method === 'flatMap') return `RT.flat_map${formatList('(', [o, args[0]], ')')}`
      if (method === 'filter') return `RT.filter${formatList('(', [o, args[0]], ')')}`
      if (method === 'some') return `RT.some${formatList('(', [o, args[0]], ')')}`
      if (method === 'every') return `RT.every${formatList('(', [o, args[0]], ')')}`
      if (method === 'find') return `RT.find${formatList('(', [o, args[0]], ')')}`
      if (method === 'findIndex') return `RT.find_index${formatList('(', [o, args[0]], ')')}`
      if (method === 'forEach') return `RT.for_each${formatList('(', [o, args[0]], ')')}`
      if (method === 'reduce') return `RT.reduce${formatList('(', [o, args[0], args.length > 1 ? 'true' : 'false', args[1] ?? 'null'], ')')}`
      if (method === 'slice' || method === 'subarray') return `RT.slice(${o}, ${args[0] ?? '0'}, ${args[1] ?? 'null'})`
      if (method === 'set') return `RT.call_set(${o}, ${argsArr})`
      if (method === 'at') return `RT.at(${o}, ${args[0] ?? '0'})`
      if (method === 'entries') return `RT.entries(${o})`
      if (method === 'includes') return `RT.includes(${o}, ${args[0]})`
      if (method === 'indexOf') return `RT.index_of(${o}, ${args[0]}, ${args[1] ?? '0'})`
      if (method === 'lastIndexOf') return `RT.last_index_of(${o}, ${args[0]}, ${args[1] ?? 'null'})`
      if (method === 'push') return `RT.push_many(${o}, ${argsArr})`
      if (method === 'pop') return `RT.pop_arr(${o})`
      if (method === 'shift') return `RT.shift_arr(${o})`
      if (method === 'unshift') return `RT.unshift_many(${o}, ${argsArr})`
      if (method === 'splice') return `RT.splice_arr(${o}, ${args[0] ?? '0'}, ${args[1] ?? 'null'}, ${sliceArgsArr(2)})`
      if (method === 'sort') return `RT.sort_arr${formatList('(', [o, args[0] ?? 'null'], ')')}`
      if (method === 'reverse') return `RT.reverse_arr(${o})`
      if (method === 'join') return `RT.join_arr(${o}, ${args[0] ?? '","'})`
      if (method === 'concat') return `RT.concat_arr(${o}, ${argsArr})`
      if (method === 'flat') return `RT.flat_arr(${o}, ${args[0] ?? '1'})`
      if (method === 'fill') return `RT.fill_arr(${o}, ${args[0] ?? 'null'}, ${args[1] ?? '0'}, ${args[2] ?? 'null'})`
      if (method === 'toFixed') return `("%." + str(int(${args[0] ?? '0'})) + "f") % RT.num(${o})`
      if (method === 'trim') return `RT.js_str(${o}).strip_edges()`
      if (method === 'trimStart') return `RT.js_str(${o}).lstrip(" \\t\\r\\n")`
      if (method === 'trimEnd') return `RT.js_str(${o}).rstrip(" \\t\\r\\n")`
      if (method === 'toLowerCase') return `RT.js_str(${o}).to_lower()`
      if (method === 'toUpperCase') return `RT.js_str(${o}).to_upper()`
      if (method === 'startsWith') return `RT.js_str(${o}).begins_with(RT.js_str(${args[0] ?? '""'}))`
      if (method === 'endsWith') return `RT.js_str(${o}).ends_with(RT.js_str(${args[0] ?? '""'}))`
      if (method === 'split') return `RT.str_split(${o}, ${args[0] ?? 'null'})`
      if (method === 'padStart') return `RT.str_pad_start(${o}, ${args[0] ?? '0'}, ${args[1] ?? '" "' })`
      if (method === 'padEnd') return `RT.str_pad_end(${o}, ${args[0] ?? '0'}, ${args[1] ?? '" "' })`
      if (method === 'repeat') return `RT.str_repeat(${o}, ${args[0] ?? '0'})`
      if (method === 'charCodeAt') return `RT.char_code_at(${o}, ${args[0] ?? '0'})`
      if (method === 'charAt') return `RT.char_at(${o}, ${args[0] ?? '0'})`
      if (method === 'substring') return `RT.str_substring(${o}, ${args[0] ?? '0'}, ${args[1] ?? 'null'})`
      if (method === 'replace') return `RT.str_replace_once(${o}, ${args[0] ?? '""'}, ${args[1] ?? '""'})`
      return `RT.js_str(${o}).replace(RT.js_str(${args[0] ?? '""'}), RT.js_str(${args[1] ?? '""'}))`
    }

    if (builtinMethod) {
      if (!isOptionalCall) {
        if (hoist && !ts.isIdentifier(objNode) && node.arguments.length > 0) {
          const oc = nextTemp(ctx, '_oc')
          hoist.lines.push(`${hoist.indent}var ${oc} = ${obj}`)
          return emitBuiltin(oc, indent)
        }
        return emitBuiltin(obj, indent)
      }
      if (hoist) {
        const oc = nextTemp(ctx, '_oc')
        hoist.lines.push(`${hoist.indent}var ${oc} = ${obj}`)
        return emitGuardedCall(`${oc} != null`, useIndent => emitBuiltin(oc, useIndent))
      }
      return `(null if (${obj}) == null else ${emitBuiltin(obj, indent)})`
    }

    // General method call on an object / dictionary / module
    if (isOptionalCall && hoist) {
      const oc = nextTemp(ctx, '_oc')
      hoist.lines.push(`${hoist.indent}var ${oc} = ${obj}`)
      if (node.questionDotToken) {
        const fnTmp = nextTemp(ctx, '_cf')
        hoist.lines.push(`${hoist.indent}var ${fnTmp} = null if ${oc} == null else RT.get_prop(${oc}, ${gdString(method)})`)
        return emitGuardedCall(`${fnTmp} is Callable`, useIndent => {
          const { argsArr } = emitArgs(useIndent)
          return `RT.invoke(${fnTmp}, ${argsArr})`
        })
      }
      return emitGuardedCall(`${oc} != null`, useIndent => {
        const { argsArr } = emitArgs(useIndent)
        return `RT.invoke_opt(RT.get_prop(${oc}, ${gdString(method)}), ${argsArr})`
      })
    }
    if (hoist && !ts.isIdentifier(objNode) && node.arguments.length > 0) {
      const oc = nextTemp(ctx, '_oc')
      hoist.lines.push(`${hoist.indent}var ${oc} = ${obj}`)
      const { argsArr } = emitArgs(indent)
      return `${invokeFn}(RT.get_prop(${oc}, ${gdString(method)}), ${argsArr})`
    }
    const { argsArr } = emitArgs(indent)
    return `${invokeFn}(RT.get_prop(${obj}, ${gdString(method)}), ${argsArr})`
  }

  const calleeExpr = emitExpr(ctx, callee, indent)
  const hoist = currentHoist(ctx)
  if (isOptionalCall && hoist) {
    const fnTmp = nextTemp(ctx, '_cf')
    hoist.lines.push(`${hoist.indent}var ${fnTmp} = ${calleeExpr}`)
    return emitGuardedCall(`${fnTmp} is Callable`, useIndent => {
      const { argsArr } = emitArgs(useIndent)
      return `RT.invoke(${fnTmp}, ${argsArr})`
    })
  }
  const { argsArr } = emitArgs(indent)
  return `${invokeFn}(${calleeExpr}, ${argsArr})`
}

function applyAssignOp(op: ts.SyntaxKind, cur: string, val: string): string {
  if (op === ts.SyntaxKind.EqualsToken) return val
  if (op === ts.SyntaxKind.PlusEqualsToken) return `RT.add(${cur}, ${val})`
  if (op === ts.SyntaxKind.MinusEqualsToken) return `(RT.num(${cur}) - RT.num(${val}))`
  if (op === ts.SyntaxKind.AsteriskEqualsToken) return `(RT.num(${cur}) * RT.num(${val}))`
  if (op === ts.SyntaxKind.AsteriskAsteriskEqualsToken) return `pow(RT.num(${cur}), RT.num(${val}))`
  if (op === ts.SyntaxKind.SlashEqualsToken) return `(RT.num(${cur}) / RT.num(${val}))`
  if (op === ts.SyntaxKind.PercentEqualsToken) return `RT.rem(${cur}, ${val})`
  if (op === ts.SyntaxKind.BarEqualsToken) return `(RT.i32(${cur}) | RT.i32(${val}))`
  if (op === ts.SyntaxKind.AmpersandEqualsToken) return `(RT.i32(${cur}) & RT.i32(${val}))`
  if (op === ts.SyntaxKind.CaretEqualsToken) return `(RT.i32(${cur}) ^ RT.i32(${val}))`
  if (op === ts.SyntaxKind.LessThanLessThanEqualsToken) return `RT.i32(RT.i32(${cur}) << (RT.i32(${val}) & 31))`
  if (op === ts.SyntaxKind.GreaterThanGreaterThanEqualsToken) return `(RT.i32(${cur}) >> (RT.i32(${val}) & 31))`
  if (op === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken) return `((RT.i32(${cur}) & 0xffffffff) >> (RT.i32(${val}) & 31))`
  if (op === ts.SyntaxKind.AmpersandAmpersandEqualsToken) return `(${val} if RT.truthy(${cur}) else (${cur}))`
  if (op === ts.SyntaxKind.BarBarEqualsToken) return `((${cur}) if RT.truthy(${cur}) else (${val}))`
  if (op === ts.SyntaxKind.QuestionQuestionEqualsToken) return `(${val} if (${cur}) == null else (${cur}))`
  return val
}

function emitDestructureAssign(ctx: GdEmitContext, rawTarget: ts.Expression, valExpr: string, indent: string): string[] {
  let target = unwrapTs(rawTarget)
  while (ts.isParenthesizedExpression(target)) target = unwrapTs(target.expression)

  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const lines: string[] = []
    const checkTmp = nextTemp(ctx, '_opt')
    lines.push(`${indent}var ${checkTmp} = ${valExpr}`)
    const defFrame = makeHoistFrame(indent + '\t')
    ctx.hoistStack.push(defFrame)
    let defExpr: string
    try {
      defExpr = emitExpr(ctx, target.right, indent + '\t')
    } finally {
      ctx.hoistStack.pop()
    }
    lines.push(`${indent}if ${checkTmp} == null:`)
    lines.push(...defFrame.lines)
    lines.push(`${indent}\t${checkTmp} = ${defExpr}`)
    lines.push(...emitDestructureAssign(ctx, target.left, checkTmp, indent))
    return lines
  }

  if (ts.isIdentifier(target)) {
    return [`${indent}${varRef(ctx, target.text)} = ${valExpr}`]
  }

  if (ts.isPropertyAccessExpression(target)) {
    return withHoist(ctx, indent, () => {
      const objExpr = emitExpr(ctx, target.expression, indent)
      return [`${indent}RT.set_prop(${objExpr}, ${gdString(target.name.text)}, ${valExpr})`]
    })
  }

  if (ts.isElementAccessExpression(target)) {
    return withHoist(ctx, indent, () => {
      const objExpr = emitExpr(ctx, target.expression, indent)
      const keyExpr = emitExpr(ctx, target.argumentExpression, indent)
      return [`${indent}RT.set_prop(${objExpr}, ${keyExpr}, ${valExpr})`]
    })
  }

  if (ts.isArrayLiteralExpression(target)) {
    const lines: string[] = []
    const tmp = /^[A-Za-z_][A-Za-z0-9_]*$/.test(valExpr) ? valExpr : nextTemp(ctx, '_da')
    if (tmp !== valExpr) lines.push(`${indent}var ${tmp} = ${valExpr}`)
    for (const [idx, el] of target.elements.entries()) {
      if (ts.isOmittedExpression(el)) continue
      if (ts.isSpreadElement(el)) {
        lines.push(...emitDestructureAssign(ctx, el.expression, `RT.slice(${tmp}, ${idx})`, indent))
        continue
      }
      lines.push(...emitDestructureAssign(ctx, el, `RT.get_prop(${tmp}, ${idx})`, indent))
    }
    return lines
  }

  if (ts.isObjectLiteralExpression(target)) {
    const lines: string[] = []
    const tmp = /^[A-Za-z_][A-Za-z0-9_]*$/.test(valExpr) ? valExpr : nextTemp(ctx, '_da')
    if (tmp !== valExpr) lines.push(`${indent}var ${tmp} = ${valExpr}`)
    const excludedKeys: string[] = []
    const hasRest = target.properties.some(p => ts.isSpreadAssignment(p))
    for (const prop of target.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const restAccess = `RT.omit_dict(${tmp}, ${formatList('[', excludedKeys, ']')})`
        lines.push(...emitDestructureAssign(ctx, prop.expression, restAccess, indent))
        continue
      }
      if (ts.isShorthandPropertyAssignment(prop)) {
        const keyExpr = gdString(prop.name.text)
        excludedKeys.push(keyExpr)
        const access = `RT.get_prop(${tmp}, ${keyExpr})`
        if (prop.objectAssignmentInitializer) {
          const checkTmp = nextTemp(ctx, '_opt')
          lines.push(`${indent}var ${checkTmp} = ${access}`)
          const defFrame = makeHoistFrame(indent + '\t')
          ctx.hoistStack.push(defFrame)
          let defExpr: string
          try {
            defExpr = emitExpr(ctx, prop.objectAssignmentInitializer, indent + '\t')
          } finally {
            ctx.hoistStack.pop()
          }
          lines.push(`${indent}if ${checkTmp} == null:`)
          lines.push(...defFrame.lines)
          lines.push(`${indent}\t${checkTmp} = ${defExpr}`)
          lines.push(`${indent}${varRef(ctx, prop.name.text)} = ${checkTmp}`)
        } else {
          lines.push(`${indent}${varRef(ctx, prop.name.text)} = ${access}`)
        }
        continue
      }
      if (ts.isPropertyAssignment(prop)) {
        let keyExpr = ''
        const keyLines = withHoist(ctx, indent, () => {
          keyExpr = propKeyExpr(ctx, prop.name, indent)
          return []
        })
        lines.push(...keyLines)
        if (hasRest && ts.isComputedPropertyName(prop.name)) {
          const keyTmp = nextTemp(ctx, '_dk')
          lines.push(`${indent}var ${keyTmp} = ${keyExpr}`)
          keyExpr = keyTmp
        }
        excludedKeys.push(keyExpr)
        const access = `RT.get_prop(${tmp}, ${keyExpr})`
        lines.push(...emitDestructureAssign(ctx, prop.initializer, access, indent))
      }
    }
    return lines
  }

  return []
}

function emitAssignValue(ctx: GdEmitContext, node: ts.BinaryExpression, indent: string): { lines: string[]; value: string } {
  const op = node.operatorToken.kind
  let lhs = unwrapTs(node.left)
  while (ts.isParenthesizedExpression(lhs)) lhs = unwrapTs(lhs.expression)

  // Logical assignments (&&=, ||=, ??=) must short-circuit RHS evaluation and avoid redundant set_prop.
  if (op === ts.SyntaxKind.AmpersandAmpersandEqualsToken || op === ts.SyntaxKind.BarBarEqualsToken || op === ts.SyntaxKind.QuestionQuestionEqualsToken) {
    const condFor = (cur: string) =>
      op === ts.SyntaxKind.AmpersandAmpersandEqualsToken ? `RT.truthy(${cur})`
        : op === ts.SyntaxKind.BarBarEqualsToken ? `not RT.truthy(${cur})`
          : `${cur} == null`
    const evalRhs = (bodyIndent: string) => {
      const rhsFrame = makeHoistFrame(bodyIndent)
      ctx.hoistStack.push(rhsFrame)
      try {
        const rhs: { lines: string[]; value: string } = ts.isBinaryExpression(node.right) && isAssignmentOp(node.right.operatorToken.kind)
          ? emitAssignValue(ctx, node.right, bodyIndent)
          : { lines: [], value: emitExpr(ctx, node.right, bodyIndent) }
        return { lines: [...rhsFrame.lines, ...rhs.lines], value: rhs.value }
      } finally {
        ctx.hoistStack.pop()
      }
    }
    if (ts.isIdentifier(lhs)) {
      const target = varRef(ctx, lhs.text)
      const rhs = evalRhs(indent + '\t')
      return {
        lines: [
          `${indent}if ${condFor(target)}:`,
          ...rhs.lines,
          `${indent}\t${target} = ${rhs.value}`
        ],
        value: target
      }
    } else if (ts.isPropertyAccessExpression(lhs)) {
      const objTmp = nextTemp(ctx, '_ao')
      const curTmp = nextTemp(ctx, '_ac')
      const key = gdString(lhs.name.text)
      const rhs = evalRhs(indent + '\t')
      return {
        lines: [
          `${indent}var ${objTmp} = ${emitExpr(ctx, lhs.expression, indent)}`,
          `${indent}var ${curTmp} = RT.get_prop(${objTmp}, ${key})`,
          `${indent}if ${condFor(curTmp)}:`,
          ...rhs.lines,
          `${indent}\t${curTmp} = RT.set_prop(${objTmp}, ${key}, ${rhs.value})`
        ],
        value: curTmp
      }
    } else if (ts.isElementAccessExpression(lhs)) {
      const objTmp = nextTemp(ctx, '_ao')
      const keyTmp = nextTemp(ctx, '_ak')
      const curTmp = nextTemp(ctx, '_ac')
      const rhs = evalRhs(indent + '\t')
      return {
        lines: [
          `${indent}var ${objTmp} = ${emitExpr(ctx, lhs.expression, indent)}`,
          `${indent}var ${keyTmp} = ${emitExpr(ctx, lhs.argumentExpression, indent)}`,
          `${indent}var ${curTmp} = RT.get_prop(${objTmp}, ${keyTmp})`,
          `${indent}if ${condFor(curTmp)}:`,
          ...rhs.lines,
          `${indent}\t${curTmp} = RT.set_prop(${objTmp}, ${keyTmp}, ${rhs.value})`
        ],
        value: curTmp
      }
    }
  }

  const capture = (fn: () => string): { lines: string[]; value: string } => {
    const frame = makeHoistFrame(indent)
    ctx.hoistStack.push(frame)
    try {
      const value = fn()
      return { lines: frame.lines, value }
    } finally {
      ctx.hoistStack.pop()
    }
  }

  const emitRhs = (): { lines: string[]; value: string } => {
    const unwrappedRight = unwrapTs(node.right)
    if (ts.isBinaryExpression(unwrappedRight) && isAssignmentOp(unwrappedRight.operatorToken.kind)) {
      const frame = makeHoistFrame(indent)
      ctx.hoistStack.push(frame)
      try {
        const res = emitAssignValue(ctx, unwrappedRight, indent)
        return { lines: [...frame.lines, ...res.lines], value: res.value }
      } finally {
        ctx.hoistStack.pop()
      }
    }
    return capture(() => emitExpr(ctx, node.right, indent))
  }

  if (ts.isIdentifier(lhs)) {
    const rhs = emitRhs()
    const lines = [...rhs.lines]
    const target = varRef(ctx, lhs.text)
    lines.push(`${indent}${target} = ${applyAssignOp(op, target, rhs.value)}`)
    return { lines, value: target }
  } else if (ts.isPropertyAccessExpression(lhs)) {
    const objTmp = nextTemp(ctx, '_ao')
    const objCap = capture(() => emitExpr(ctx, lhs.expression, indent))
    const lines: string[] = [...objCap.lines, `${indent}var ${objTmp} = ${objCap.value}`]
    const rhs = emitRhs()
    lines.push(...rhs.lines)
    const key = gdString(lhs.name.text)
    const valTmp = nextTemp(ctx, '_av')
    const nextVal = op === ts.SyntaxKind.EqualsToken ? rhs.value : applyAssignOp(op, `RT.get_prop(${objTmp}, ${key})`, rhs.value)
    lines.push(`${indent}var ${valTmp} = RT.set_prop(${objTmp}, ${key}, ${nextVal})`)
    return { lines, value: valTmp }
  } else if (ts.isElementAccessExpression(lhs)) {
    const objTmp = nextTemp(ctx, '_ao')
    const keyTmp = nextTemp(ctx, '_ak')
    const objCap = capture(() => emitExpr(ctx, lhs.expression, indent))
    const keyCap = capture(() => emitExpr(ctx, lhs.argumentExpression, indent))
    const lines: string[] = [
      ...objCap.lines,
      `${indent}var ${objTmp} = ${objCap.value}`,
      ...keyCap.lines,
      `${indent}var ${keyTmp} = ${keyCap.value}`
    ]
    const rhs = emitRhs()
    lines.push(...rhs.lines)
    const valTmp = nextTemp(ctx, '_av')
    const nextVal = op === ts.SyntaxKind.EqualsToken ? rhs.value : applyAssignOp(op, `RT.get_prop(${objTmp}, ${keyTmp})`, rhs.value)
    lines.push(`${indent}var ${valTmp} = RT.set_prop(${objTmp}, ${keyTmp}, ${nextVal})`)
    return { lines, value: valTmp }
  } else if (ts.isArrayLiteralExpression(lhs) || ts.isObjectLiteralExpression(lhs)) {
    const rhs = emitRhs()
    const daTmp = nextTemp(ctx, '_da')
    const lines: string[] = [...rhs.lines, `${indent}var ${daTmp} = ${rhs.value}`]
    lines.push(...emitDestructureAssign(ctx, lhs, daTmp, indent))
    return { lines, value: daTmp }
  }
  const rhs = emitRhs()
  return { lines: [...rhs.lines], value: rhs.value }
}

function emitAssignStmt(ctx: GdEmitContext, node: ts.BinaryExpression, indent: string): string[] {
  return emitAssignValue(ctx, node, indent).lines
}

function emitUnaryMutValue(ctx: GdEmitContext, operand: ts.Expression, delta: 1 | -1, indent: string): { lines: string[]; beforeExpr: string; afterExpr: string } {
  const lhs = unwrapTs(operand)
  const sign = delta > 0 ? '+ 1' : '- 1'
  if (ts.isIdentifier(lhs)) {
    const target = varRef(ctx, lhs.text)
    const oldTmp = nextTemp(ctx, '_u')
    return {
      lines: [`${indent}var ${oldTmp} = ${target}`, `${indent}${target} = RT.num(${oldTmp}) ${sign}`],
      beforeExpr: oldTmp,
      afterExpr: target
    }
  }
  if (ts.isPropertyAccessExpression(lhs)) {
    const objTmp = nextTemp(ctx, '_uo')
    const oldTmp = nextTemp(ctx, '_u')
    const newTmp = nextTemp(ctx, '_un')
    const key = gdString(lhs.name.text)
    return {
      lines: [
        `${indent}var ${objTmp} = ${emitExpr(ctx, lhs.expression, indent)}`,
        `${indent}var ${oldTmp} = RT.get_prop(${objTmp}, ${key})`,
        `${indent}var ${newTmp} = RT.num(${oldTmp}) ${sign}`,
        `${indent}RT.set_prop(${objTmp}, ${key}, ${newTmp})`
      ],
      beforeExpr: oldTmp,
      afterExpr: newTmp
    }
  }
  if (ts.isElementAccessExpression(lhs)) {
    const objTmp = nextTemp(ctx, '_uo')
    const keyTmp = nextTemp(ctx, '_uk')
    const oldTmp = nextTemp(ctx, '_u')
    const newTmp = nextTemp(ctx, '_un')
    return {
      lines: [
        `${indent}var ${objTmp} = ${emitExpr(ctx, lhs.expression, indent)}`,
        `${indent}var ${keyTmp} = ${emitExpr(ctx, lhs.argumentExpression, indent)}`,
        `${indent}var ${oldTmp} = RT.get_prop(${objTmp}, ${keyTmp})`,
        `${indent}var ${newTmp} = RT.num(${oldTmp}) ${sign}`,
        `${indent}RT.set_prop(${objTmp}, ${keyTmp}, ${newTmp})`
      ],
      beforeExpr: oldTmp,
      afterExpr: newTmp
    }
  }
  return { lines: [], beforeExpr: 'null', afterExpr: 'null' }
}

function emitUnaryMutStmt(ctx: GdEmitContext, operand: ts.Expression, delta: 1 | -1, indent: string): string[] {
  return emitUnaryMutValue(ctx, operand, delta, indent).lines
}

function emitScopedBody(ctx: GdEmitContext, stmt: ts.Statement, indent: string): string[] {
  pushBlockScope(ctx)
  try {
    return ts.isBlock(stmt)
      ? emitBlockStatements(ctx, stmt.statements, indent)
      : emitStmt(ctx, stmt, indent)
  } finally {
    popBlockScope(ctx)
  }
}

function emitExprStmt(ctx: GdEmitContext, expr: ts.Expression, indent: string): string[] {
  let node = unwrapTs(expr)
  while (ts.isParenthesizedExpression(node)) node = unwrapTs(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    return [...emitExprStmt(ctx, node.left, indent), ...emitExprStmt(ctx, node.right, indent)]
  }
  if (ts.isBinaryExpression(node) && isAssignmentOp(node.operatorToken.kind)) {
    return emitAssignStmt(ctx, node, indent)
  }
  if (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) {
    if (node.operator === ts.SyntaxKind.PlusPlusToken) return emitUnaryMutStmt(ctx, node.operand, 1, indent)
    if (node.operator === ts.SyntaxKind.MinusMinusToken) return emitUnaryMutStmt(ctx, node.operand, -1, indent)
  }
  return [`${indent}${emitExpr(ctx, node, indent)}`]
}

function nodeRefsAnyName(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (!names.size) return false
  let hit = false
  const walk = (n: ts.Node) => {
    if (hit) return
    if (ts.isIdentifier(n) && names.has(n.text)) {
      const p = n.parent
      const isPropName = p && ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n))
      if (!isPropName) {
        hit = true
        return
      }
    }
    ts.forEachChild(n, walk)
  }
  walk(node)
  return hit
}

function emitBlockStatements(ctx: GdEmitContext, stmts: readonly ts.Statement[], indent: string): string[] {
  const out: string[] = []
  const predeclaredBoxedFuncs = new Map<ts.FunctionDeclaration, string>()
  const hoistedAtTop = new Set<ts.FunctionDeclaration>()

  // Collect block-level var names declared before each statement so pure local `function` declarations
  // can hoist cleanly above forward calls while still seeing boxed slots for mutual/closure references.
  const blockVarsSoFar = new Set<string>()
  const earlyFuncInits: Array<{ decl: ts.FunctionDeclaration; rawName: string }> = []

  for (const stmt of stmts) {
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        const collect = (b: ts.BindingName) => {
          if (ts.isIdentifier(b)) blockVarsSoFar.add(b.text)
          else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) {
            for (const el of b.elements) {
              if (ts.isBindingElement(el)) collect(el.name)
            }
          }
        }
        collect(d.name)
      }
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const rawName = stmt.name.text
      if (ctx.boxedVars.has(rawName)) {
        const fnName = declareLocal(ctx, rawName)
        predeclaredBoxedFuncs.set(stmt, fnName)
        out.push(`${indent}var ${fnName} = [null]`)
        if (stmt.body && !nodeRefsAnyName(stmt.body, blockVarsSoFar)) {
          hoistedAtTop.add(stmt)
          earlyFuncInits.push({ decl: stmt, rawName })
        }
      } else if (stmt.body && !nodeRefsAnyName(stmt.body, blockVarsSoFar)) {
        hoistedAtTop.add(stmt)
        earlyFuncInits.push({ decl: stmt, rawName })
      }
    }
  }

  for (const { decl, rawName } of earlyFuncInits) {
    const preBox = predeclaredBoxedFuncs.get(decl)
    if (preBox) {
      out.push(...withHoist(ctx, indent, () => {
        const lam = emitLambda(ctx, decl.parameters, decl.body)
        return [`${indent}${preBox}[0] = ${lam}`]
      }))
    } else {
      const fnName = declareLocal(ctx, rawName)
      out.push(...withHoist(ctx, indent, () => {
        const lam = emitLambda(ctx, decl.parameters, decl.body)
        return [`${indent}var ${fnName} = ${lam}`]
      }))
    }
  }

  for (const stmt of stmts) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      if (hoistedAtTop.has(stmt)) continue
      const preBox = predeclaredBoxedFuncs.get(stmt)
      if (preBox) {
        out.push(...withHoist(ctx, indent, () => {
          const lam = emitLambda(ctx, stmt.parameters, stmt.body)
          return [`${indent}${preBox}[0] = ${lam}`]
        }))
        continue
      }
    }
    out.push(...emitStmt(ctx, stmt, indent, false))
  }
  return out
}

export function emitStmt(ctx: GdEmitContext, stmt: ts.Statement, indent: string, isModuleTop = false): string[] {
  if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isImportDeclaration(stmt) || ts.isEmptyStatement(stmt)) {
    return []
  }
  if (ts.isVariableStatement(stmt)) {
    const out: string[] = []
    for (const decl of stmt.declarationList.declarations) {
      const declInit = decl.initializer
      if (!isModuleTop && ts.isIdentifier(decl.name) && ctx.boxedVars.has(decl.name.text) && declInit) {
        let init = declInit
        while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          const fnName = declareLocal(ctx, decl.name.text)
          out.push(`${indent}var ${fnName} = [null]`)
          out.push(...withHoist(ctx, indent, () => {
            const lam = emitExpr(ctx, declInit, indent)
            return [`${indent}${fnName}[0] = ${lam}`]
          }))
          continue
        }
      }
      out.push(...withHoist(ctx, indent, () => {
        const rhs = decl.initializer ? emitExpr(ctx, decl.initializer, indent) : 'null'
        return emitBindingDecls(ctx, decl.name, rhs, indent, isModuleTop)
      }))
    }
    return out
  }
  if (ts.isFunctionDeclaration(stmt) && stmt.name) {
    if (isModuleTop) return [] // Emitted as top-level `func` below
    const rawName = stmt.name.text
    const isBoxed = ctx.boxedVars.has(rawName)
    const fnName = declareLocal(ctx, rawName)
    if (isBoxed) {
      const declLine = `${indent}var ${fnName} = [null]`
      const initLines = withHoist(ctx, indent, () => {
        const lam = emitLambda(ctx, stmt.parameters, stmt.body)
        return [`${indent}${fnName}[0] = ${lam}`]
      })
      return [declLine, ...initLines]
    }
    return withHoist(ctx, indent, () => {
      const lam = emitLambda(ctx, stmt.parameters, stmt.body)
      return [`${indent}var ${fnName} = ${lam}`]
    })
  }
  if (ts.isReturnStatement(stmt)) {
    return withHoist(ctx, indent, () => [stmt.expression ? `${indent}return ${emitExpr(ctx, stmt.expression, indent)}` : `${indent}return`])
  }
  if (ts.isBreakStatement(stmt)) return emitJump(ctx, 'break', stmt.label?.text, indent)
  if (ts.isContinueStatement(stmt)) return emitJump(ctx, 'continue', stmt.label?.text, indent)
  if (ts.isLabeledStatement(stmt)) {
    const labels: string[] = []
    let inner: ts.Statement = stmt
    while (ts.isLabeledStatement(inner)) {
      labels.push(inner.label.text)
      inner = inner.statement
    }
    if (
      ts.isForStatement(inner) || ts.isForOfStatement(inner) || ts.isForInStatement(inner) ||
      ts.isWhileStatement(inner) || ts.isDoStatement(inner) || ts.isSwitchStatement(inner)
    ) {
      ctx.pendingLabels = labels
      try {
        return emitStmt(ctx, inner, indent, isModuleTop)
      } finally {
        ctx.pendingLabels = []
      }
    }
    const boundary = pushLoopBoundary(ctx, 'label_block', labels)
    let body: string[]
    try {
      body = ts.isBlock(inner)
        ? emitScopedBody(ctx, inner, indent + '\t')
        : emitStmt(ctx, inner, indent + '\t', isModuleTop)
    } finally {
      ctx.loopStack.pop()
    }
    return [
      ...emitBoundaryPrelude(boundary, indent),
      `${indent}while true:`,
      ...(body.length ? body : [`${indent}\tpass`]),
      `${indent}\tbreak`,
      ...emitLoopPostChecks(ctx, boundary, indent)
    ]
  }
  if (ts.isThrowStatement(stmt)) {
    return withHoist(ctx, indent, () => [`${indent}assert(false, str(${emitExpr(ctx, stmt.expression, indent)}))`])
  }
  if (ts.isIfStatement(stmt)) {
    const condLines = withHoist(ctx, indent, () => [`${indent}if RT.truthy(${emitExpr(ctx, stmt.expression, indent)}):`])
    const lines = [...condLines]
    const thenBody = emitScopedBody(ctx, stmt.thenStatement, indent + '\t')
    lines.push(...(thenBody.length ? thenBody : [`${indent}\tpass`]))
    if (stmt.elseStatement) {
      if (ts.isIfStatement(stmt.elseStatement)) {
        const elifLines = emitStmt(ctx, stmt.elseStatement, indent)
        if (elifLines[0]?.startsWith(`${indent}if `)) {
          elifLines[0] = elifLines[0].replace(/^(\t*)if /, '$1elif ')
          lines.push(...elifLines)
        } else {
          lines.push(`${indent}else:`)
          lines.push(...elifLines.flatMap(line => line.split('\n').map(sub => '\t' + sub)))
        }
      } else {
        lines.push(`${indent}else:`)
        const elseBody = emitScopedBody(ctx, stmt.elseStatement, indent + '\t')
        lines.push(...(elseBody.length ? elseBody : [`${indent}\tpass`]))
      }
    }
    return lines
  }
  if (ts.isSwitchStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const disc = nextTemp(ctx, '_sw')
    const idxVar = nextTemp(ctx, '_swi')
    const lines = withHoist(ctx, indent, () => [
      `${indent}var ${disc} = ${emitExpr(ctx, stmt.expression, indent)}`,
      `${indent}var ${idxVar} := -1`
    ])
    const clauses = stmt.caseBlock.clauses
    let defaultIndex = -1
    for (let i = 0; i < clauses.length; i++) {
      const clause = clauses[i]
      if (ts.isDefaultClause(clause)) {
        defaultIndex = i
        continue
      }
      const checkLines = withHoist(ctx, indent + '\t', () => [
        `${indent}\tif RT.eq(${disc}, ${emitExpr(ctx, clause.expression, indent + '\t')}):`,
        `${indent}\t\t${idxVar} = ${i}`
      ])
      lines.push(`${indent}if ${idxVar} == -1:`, ...checkLines)
    }
    if (defaultIndex >= 0) {
      lines.push(`${indent}if ${idxVar} == -1:`, `${indent}\t${idxVar} = ${defaultIndex}`)
    }
    const boundary = pushLoopBoundary(ctx, 'switch', labels)
    lines.push(`${indent}while true:`)
    try {
      for (let i = 0; i < clauses.length; i++) {
        pushBlockScope(ctx)
        const body = emitBlockStatements(ctx, clauses[i].statements, indent + '\t\t')
        popBlockScope(ctx)
        if (body.length) {
          lines.push(`${indent}\tif ${idxVar} >= 0 and ${idxVar} <= ${i}:`)
          lines.push(...body)
        }
      }
    } finally {
      ctx.loopStack.pop()
    }
    lines.push(`${indent}\tbreak`)
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isForOfStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const boundary = pushLoopBoundary(ctx, 'loop', labels)
    pushBlockScope(ctx)
    const lines: string[] = []
    try {
      const loopVar = nextTemp(ctx, '_el')
      const header = withHoist(ctx, indent, () => [`${indent}for ${loopVar} in RT.iter(${emitExpr(ctx, stmt.expression, indent)}):`])
      lines.push(...header)
      if (ts.isVariableDeclarationList(stmt.initializer)) {
        const decl = stmt.initializer.declarations[0]
        lines.push(...withHoist(ctx, indent + '\t', () => emitBindingDecls(ctx, decl.name, loopVar, indent + '\t', false)))
      } else {
        lines.push(...emitDestructureAssign(ctx, stmt.initializer, loopVar, indent + '\t'))
      }
      const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
      lines.push(...(body.length ? body : [`${indent}\tpass`]))
    } finally {
      ctx.loopStack.pop()
      popBlockScope(ctx)
    }
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isForInStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const boundary = pushLoopBoundary(ctx, 'loop', labels)
    pushBlockScope(ctx)
    const lines: string[] = []
    try {
      const loopVar = nextTemp(ctx, '_k')
      const srcVar = nextTemp(ctx, '_obj')
      const header = withHoist(ctx, indent, () => [
        `${indent}var ${srcVar} = ${emitExpr(ctx, stmt.expression, indent)}`,
        `${indent}for ${loopVar} in (${srcVar}.keys() if ${srcVar} is Dictionary else range(RT.len_of(${srcVar}))):`
      ])
      lines.push(...header)
      if (ts.isVariableDeclarationList(stmt.initializer)) {
        const decl = stmt.initializer.declarations[0]
        lines.push(...withHoist(ctx, indent + '\t', () => emitBindingDecls(ctx, decl.name, `RT.js_str(${loopVar})`, indent + '\t', false)))
      } else {
        lines.push(...emitDestructureAssign(ctx, stmt.initializer, `RT.js_str(${loopVar})`, indent + '\t'))
      }
      const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
      lines.push(...(body.length ? body : [`${indent}\tpass`]))
    } finally {
      ctx.loopStack.pop()
      popBlockScope(ctx)
    }
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isForStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const boundary = pushLoopBoundary(ctx, 'loop', labels)
    pushBlockScope(ctx)
    const lines: string[] = []
    try {
      const initializer = stmt.initializer
      if (initializer) {
        if (ts.isVariableDeclarationList(initializer)) {
          lines.push(...withHoist(ctx, indent, () => {
            const initOut: string[] = []
            for (const decl of initializer.declarations) {
              initOut.push(...emitBindingDecls(ctx, decl.name, decl.initializer ? emitExpr(ctx, decl.initializer, indent) : 'null', indent, false))
            }
            return initOut
          }))
        } else {
          lines.push(...withHoist(ctx, indent, () => emitExprStmt(ctx, initializer, indent)))
        }
      }
      const incrementor = stmt.incrementor
      const condition = stmt.condition
      if (incrementor) {
        const firstFlag = nextTemp(ctx, '_f')
        lines.push(`${indent}var ${firstFlag} := true`)
        lines.push(`${indent}while true:`)
        lines.push(`${indent}\tif ${firstFlag}:`)
        lines.push(`${indent}\t\t${firstFlag} = false`)
        lines.push(`${indent}\telse:`)
        lines.push(...withHoist(ctx, indent + '\t\t', () => emitExprStmt(ctx, incrementor, indent + '\t\t')))
        if (condition) {
          lines.push(...withHoist(ctx, indent + '\t', () => [
            `${indent}\tif not RT.truthy(${emitExpr(ctx, condition, indent + '\t')}):`,
            `${indent}\t\tbreak`
          ]))
        }
        const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
        lines.push(...(body.length ? body : [`${indent}\tpass`]))
      } else {
        lines.push(`${indent}while true:`)
        if (condition) {
          lines.push(...withHoist(ctx, indent + '\t', () => [
            `${indent}\tif not RT.truthy(${emitExpr(ctx, condition, indent + '\t')}):`,
            `${indent}\t\tbreak`
          ]))
        }
        const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
        lines.push(...(body.length ? body : [`${indent}\tpass`]))
      }
    } finally {
      ctx.loopStack.pop()
      popBlockScope(ctx)
    }
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isWhileStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const boundary = pushLoopBoundary(ctx, 'loop', labels)
    const lines = [`${indent}while true:`]
    try {
      lines.push(...withHoist(ctx, indent + '\t', () => [
        `${indent}\tif not RT.truthy(${emitExpr(ctx, stmt.expression, indent + '\t')}):`,
        `${indent}\t\tbreak`
      ]))
      const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
      lines.push(...(body.length ? body : [`${indent}\tpass`]))
    } finally {
      ctx.loopStack.pop()
    }
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isDoStatement(stmt)) {
    const labels = consumePendingLabels(ctx)
    const boundary = pushLoopBoundary(ctx, 'loop', labels)
    const firstFlag = nextTemp(ctx, '_df')
    const lines = [
      `${indent}var ${firstFlag} := true`,
      `${indent}while true:`,
      `${indent}\tif ${firstFlag}:`,
      `${indent}\t\t${firstFlag} = false`,
      `${indent}\telse:`,
      ...withHoist(ctx, indent + '\t\t', () => [
        `${indent}\t\tif not RT.truthy(${emitExpr(ctx, stmt.expression, indent + '\t\t')}):`,
        `${indent}\t\t\tbreak`
      ])
    ]
    try {
      const body = emitScopedBody(ctx, stmt.statement, indent + '\t')
      lines.push(...(body.length ? body : [`${indent}\tpass`]))
    } finally {
      ctx.loopStack.pop()
    }
    return [...emitBoundaryPrelude(boundary, indent), ...lines, ...emitLoopPostChecks(ctx, boundary, indent)]
  }
  if (ts.isBlock(stmt)) {
    return emitScopedBody(ctx, stmt, indent)
  }
  if (ts.isTryStatement(stmt)) {
    const out = emitScopedBody(ctx, stmt.tryBlock, indent)
    if (stmt.finallyBlock) out.push(...emitScopedBody(ctx, stmt.finallyBlock, indent))
    return out
  }
  if (ts.isExpressionStatement(stmt)) {
    return withHoist(ctx, indent, () => emitExprStmt(ctx, stmt.expression, indent))
  }
  return []
}

/** Emit a full Godot 4 GDScript module from a parsed TypeScript SourceFile and its ModuleAnalysis. */
export function emitModuleGd(
  sf: ts.SourceFile,
  fileName: string,
  rtResPath: string,
  analysis: ModuleAnalysis
): string {
  const ctx = createEmitContext(analysis)

  const lines: string[] = [
    'extends RefCounted',
    `# Compiled from ${fileName} by Ridgetop TS -> GDScript 4 compiler.`,
    `const RT = preload(${gdString(rtResPath)})`,
    ''
  ]

  for (const name of ctx.topVars) {
    lines.push(`var ${safeIdent(name)}`)
  }
  if (ctx.topVars.size) lines.push('')

  // Module initializer loads imports and runs top-level variable initializers in source order.
  pushFuncScope(ctx)
  const initBody: string[] = []
  for (const [local, ref] of ctx.importedBindings) {
    initBody.push(`\t${safeIdent(local)} = RT.get_prop(RT.mod(${gdString(ref.resPath)}), ${gdString(safeIdent(ref.exportName))})`)
  }
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt)) continue
    initBody.push(...emitStmt(ctx, stmt, '\t', true))
  }
  for (const { local, alias } of ctx.exportAliases) {
    const rhs = ctx.topFuncs.has(local) ? `Callable(self, ${gdString(safeIdent(local))})` : safeIdent(local)
    initBody.push(`\t${safeIdent(alias)} = ${rhs}`)
  }
  popFuncScope(ctx)
  lines.push('func __init_module() -> void:')
  lines.push(...(initBody.length ? initBody : ['\tpass']))
  lines.push('')

  // Top-level functions become real GDScript methods on the module instance.
  for (const stmt of sf.statements) {
    if (!ts.isFunctionDeclaration(stmt) || !stmt.name || !stmt.body) continue
    pushFuncScope(ctx)
    const fnName = safeIdent(stmt.name.text)
    const { sig, prelude } = emitParams(ctx, stmt.parameters, '\t')
    const body = emitBlockStatements(ctx, stmt.body.statements, '\t')
    popFuncScope(ctx)
    lines.push(`func ${fnName}(${sig}):`)
    const all = [...prelude, ...body]
    lines.push(...(all.length ? all : ['\tpass']))
    lines.push('')
  }

  return lines.join('\n')
}
