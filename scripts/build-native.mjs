// windows only, skips if fresh
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

if (process.platform !== 'win32') process.exit(0)

const dir = path.resolve('native/wgc')
const out = path.join(dir, 'build/Release/wgc.node')
const newest = Math.max(...['wgc.cc', 'binding.gyp'].map((f) => statSync(path.join(dir, f)).mtimeMs))
if (existsSync(out) && statSync(out).mtimeMs > newest) process.exit(0)

const electron = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version
const gyp = createRequire(import.meta.url).resolve('node-gyp/bin/node-gyp.js')
execFileSync(process.execPath, [gyp, 'rebuild', `--target=${electron}`, '--dist-url=https://electronjs.org/headers'], {
  cwd: dir,
  stdio: 'inherit'
})
