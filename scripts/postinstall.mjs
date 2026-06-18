import { execSync } from 'node:child_process'
import process from 'node:process'

try {
  execSync('pnpm -r run stub --if-present', { stdio: 'inherit' })
}
catch {
  // stub optionnel selon les packages du workspace
}

if (!process.env.VERCEL && !process.env.CI) {
  try {
    execSync('simple-git-hooks', { stdio: 'inherit' })
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[postinstall] simple-git-hooks ignoré : ${message}`)
  }
}
