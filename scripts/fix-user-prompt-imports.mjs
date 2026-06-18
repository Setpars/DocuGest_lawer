import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(import.meta.dirname, '..', 'apps', 'example', 'src')

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, files)
    }
    else if (/\.(?:vue|ts)$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

for (const file of walk(ROOT)) {
  let content = fs.readFileSync(file, 'utf8')
  const usesConfirm = content.includes('window.confirm')
  const usesAlert = content.includes('window.alert')
  if (file.endsWith('user-prompt.ts') || (!usesConfirm && !usesAlert)) {
    continue
  }

  if (usesConfirm) {
    content = content.replaceAll('window.confirm', 'userConfirm')
  }
  if (usesAlert) {
    content = content.replaceAll('window.alert', 'userAlert')
  }

  if (!content.includes(`from '@/utils/user-prompt'`)) {
    const needs = []
    if (content.includes('userConfirm')) {
      needs.push('userConfirm')
    }
    if (content.includes('userAlert')) {
      needs.push('userAlert')
    }
    const importLine = `import { ${needs.join(', ')} } from '@/utils/user-prompt'`
    if (file.endsWith('.vue')) {
      content = content.replace(
        /<script setup lang="ts">\n/,
        `<script setup lang="ts">\n${importLine}\n`,
      )
    }
    else {
      content = content.replace(
        /^(import .+\n)/m,
        `$1${importLine}\n`,
      )
      if (!content.includes(importLine)) {
        content = `${importLine}\n${content}`
      }
    }
  }

  fs.writeFileSync(file, content)
}

console.log('fix-user-prompt-imports: terminé')
