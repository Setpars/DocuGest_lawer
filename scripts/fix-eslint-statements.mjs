/**
 * Développe les if/else/for/while one-liner pour style/max-statements-per-line.
 * Usage : node scripts/fix-eslint-statements.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const TARGET_DIRS = [
  path.join(ROOT, 'apps', 'example', 'src'),
  path.join(ROOT, 'apps', 'core', 'src'),
  path.join(ROOT, 'scripts'),
]

const EXT = new Set(['.ts', '.vue', '.mjs', '.js'])

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) {
    return files
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, files)
    }
    else if (EXT.has(path.extname(entry.name))) {
      files.push(full)
    }
  }
  return files
}

function splitStatementsInBlockBody(line, indent, opener, closer) {
  const open = line.indexOf(opener)
  const close = line.lastIndexOf(closer)
  if (open === -1 || close === -1 || close <= open) {
    return null
  }
  const before = line.slice(0, open + 1)
  const body = line.slice(open + 1, close).trim()
  const after = line.slice(close)
  if (!body || body.includes('{') || body.includes('}')) {
    return null
  }
  const parts = body.split(';').map(part => part.trim()).filter(Boolean)
  if (parts.length < 2) {
    return null
  }
  const inner = `${indent}  `
  return [
    before,
    ...parts.flatMap((part, index) => {
      const suffix = index < parts.length - 1 ? ';' : ''
      return [`\n${inner}${part}${suffix}`]
    }),
    `\n${indent}${after}`,
  ].join('')
}

function expandSingleLineIf(line) {
  const match = line.match(/^(\s*)if\s+(\(.+\))\s+\{([^}]+)\}\s*$/)
  if (!match) {
    return line
  }
  const [, indent, condition, body] = match
  const statement = body.trim()
  if (!statement || statement.includes('{') || statement.includes('}')) {
    return line
  }
  const inner = `${indent}  `
  return `${indent}if ${condition} {\n${inner}${statement}\n${indent}}`
}

function expandSingleLineElse(line) {
  const match = line.match(/^(\s*)else\s+\{([^}]+)\}\s*$/)
  if (!match) {
    return line
  }
  const [, indent, body] = match
  const statement = body.trim()
  if (!statement || statement.includes('{') || statement.includes('}')) {
    return line
  }
  const inner = `${indent}  `
  return `${indent}else {\n${inner}${statement}\n${indent}}`
}

function fixLine(line) {
  let next = line
  next = expandSingleLineIf(next)
  next = expandSingleLineElse(next)

  const indentMatch = next.match(/^(\s*)/)
  const indent = indentMatch?.[1] ?? ''
  const blockExpanded = splitStatementsInBlockBody(next, indent, '{', '}')
  if (blockExpanded) {
    next = blockExpanded
  }

  return next
}

function fixContent(content) {
  const lines = content.split('\n')
  const out = lines.map(line => fixLine(line))
  return out.join('\n')
}

let changedFiles = 0
for (const file of TARGET_DIRS.flatMap(dir => walk(dir))) {
  const original = fs.readFileSync(file, 'utf8')
  const fixed = fixContent(original)
  if (fixed !== original) {
    fs.writeFileSync(file, fixed)
    changedFiles++
  }
}

console.log(`fix-eslint-statements: ${changedFiles} fichier(s) modifié(s)`)
