// Builds crates/fifofun-statement to WebAssembly and writes the committed
// module to src/lib/statement/wasm/fifofun_statement.wasm.
//
//   node scripts/build-statement-wasm.mjs
//
// The module is committed so Vercel never needs a Rust toolchain, and CI
// rebuilds it and fails on any difference. That only works if the build is
// byte-for-byte the same on Windows and Linux, which takes four things:
//
//   1. The exact rustc version, checked below rather than trusted, because a
//      newer compiler emits different code.
//   2. No dependency with a build script or a proc macro. Cargo folds the
//      host triple of those into the metadata hash of every crate above them,
//      symbol names change with it, and rustc orders functions by symbol name
//      (crates/fifofun-statement/Cargo.toml).
//   3. No machine paths in the binary. Panic locations embed the source path
//      of every crate that can panic, `D:\rust\cargo\registry\...\src\lib.rs`
//      on one machine and `/home/runner/.cargo/registry/.../src/lib.rs` on
//      another. A prefix remap fixes the prefix and leaves the separators, so
//      every source directory is remapped to a fixed forward-slash name.
//   4. No custom sections. Names and producer records describe the build, not
//      the code, so they are dropped.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const RUSTC_VERSION = '1.100.1'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const crate = join(root, 'crates', 'fifofun-statement')
const out = join(root, 'src', 'lib', 'statement', 'wasm')

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: crate, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options })
}

const rustc = run('rustc', ['--version'])
if (!rustc.startsWith(`rustc ${RUSTC_VERSION} `)) {
  throw new Error(`Expected rustc ${RUSTC_VERSION}, found ${rustc.trim()}. The committed .wasm is only reproducible with that exact compiler.`)
}

function directories(dir) {
  const found = [dir]
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== 'target' && !entry.name.startsWith('.')) {
      found.push(...directories(join(dir, entry.name)))
    }
  }
  return found
}

const metadata = JSON.parse(
  run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'wasm32-unknown-unknown'], {
    maxBuffer: 64 * 1024 * 1024,
  }),
)

// Deeper directories come later, and rustc applies the last matching remap.
const remaps = []
const remap = (from, to) => remaps.push(`--remap-path-prefix=${from}=${to}`)
for (const pkg of metadata.packages) {
  const home = dirname(pkg.manifest_path)
  const local = pkg.source === null
  const name = local ? pkg.name : `${pkg.name}-${pkg.version}`
  for (const dir of directories(home)) {
    const rest = relative(home, dir).split(sep).filter(Boolean)
    remap(dir + sep, ['', 'src', name, ...rest].join('/') + '/')
    // Cargo hands rustc the local crate's files relative to its own root.
    if (local && rest.length > 0) remap(rest.join(sep) + sep, rest.join('/') + '/')
  }
}

run('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: remaps.join('\x1f'), RUSTFLAGS: '' },
})

/** Drops every custom section (id 0), keeping the module itself untouched. */
function withoutCustomSections(module) {
  const kept = [module.subarray(0, 8)]
  let at = 8
  while (at < module.length) {
    const start = at
    const id = module[at++]
    let size = 0
    for (let shift = 0; ; shift += 7) {
      const byte = module[at++]
      size |= (byte & 0x7f) << shift
      if (byte < 0x80) break
    }
    at += size
    if (id !== 0) kept.push(module.subarray(start, at))
  }
  return Buffer.concat(kept)
}

const built = readFileSync(join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'fifofun_statement.wasm'))
const wasm = withoutCustomSections(built)

// Two separators in a row of path characters, so random bytes do not trip it.
const leaked = wasm.toString('latin1').match(/[A-Za-z]:\\[\w.-]+\\[\w.-]+|\/home\/\w+\/|\bsrc\\\w+\.rs/)
if (leaked) throw new Error(`A machine path survived the remap: ${JSON.stringify(leaked[0])}`)

const imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm))
if (imports.length > 0) throw new Error(`The module should import nothing, it imports ${JSON.stringify(imports)}`)

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'fifofun_statement.wasm'), wasm)
console.log(`src/lib/statement/wasm/fifofun_statement.wasm: ${wasm.length} bytes`)
