import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rmdir, stat, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = file => readFile(resolve(root, file), 'utf8')
const tauri = 'node_modules/@tauri-apps/cli/tauri.js'
const pkg = JSON.parse(await read('package.json'))
const config = JSON.parse(await read('src-tauri/tauri.conf.json'))
const cargo = await read('src-tauri/Cargo.toml')
const version = config.version
if (pkg.version !== version || /^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] !== version || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Версии в package.json, Cargo.toml и tauri.conf.json должны совпадать.')
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} завершился с кодом ${result.status}.`)
}

const output = resolve(root, 'src-tauri/target/customer', version)
await mkdir(output, { recursive: true })
const staging = await mkdtemp(join(output, '.build-'))
const variants = [
  { key: 'offline', label: 'Автономный, основной', args: ['build', '--config', 'src-tauri/tauri.offline.conf.json'] },
  { key: 'online', label: 'Компактный, запасной', args: ['bundle', '--bundles', 'nsis', '--no-binary-patching'] },
]
const files = []
const manifest = [`DetailingMax ${version} · Windows x64`, '']
for (const variant of variants) {
  run(process.execPath, [tauri, ...variant.args])
  const name = `DetailingMax-${version}-${variant.key}-setup.exe`
  const path = join(staging, name)
  run('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'src-tauri/custom-installer/pack.ps1', '-Destination', path,
    ...(variant.key === 'online' ? ['-Compact'] : [])])
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  await writeFile(join(staging, name + '.sha256'), `${hash.digest('hex')}  ${name}\n`)
  files.push(name, name + '.sha256')
  manifest.push(`${variant.label} · ${name} · ${(await stat(path)).size} байт`)
}
await writeFile(join(staging, 'RELEASE.txt'), manifest.join('\n') + '\n')
for (const file of [...files, 'RELEASE.txt']) await rename(join(staging, file), join(output, file))
await rmdir(staging)
console.log(output)
