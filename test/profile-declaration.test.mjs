import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Допустимые стратегии слияния файла в профиле DSH. */
const MERGE_KINDS = new Set(['byId', 'replace', 'byKey'])

/** Признаки секретов и машинного состояния: такие файлы объявлять нельзя. */
const FORBIDDEN = ['vault', 'secret', 'token', 'credential', 'password', 'keychain', 'device']

/** Запись на диск в host-части: по ней видно, есть ли у плагина свои файлы данных. */
const WRITE_CALL = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync)\s*\(/

/** Прочитать package.json как байты: BOM ломается на JSON.parse, поэтому проверяем явно. */
async function readManifest() {
  const bytes = await readFile(join(ROOT, 'package.json'))
  assert.equal(
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
    false,
    'package.json без BOM',
  )
  return JSON.parse(bytes.toString('utf8'))
}

/** Исходники host-части: index.js и все модули lib. */
async function hostSources() {
  const files = ['index.js']
  for (const name of await readdir(join(ROOT, 'lib'))) {
    if (name.endsWith('.mjs')) files.push(join('lib', name))
  }
  return Promise.all(files.map(async file => ({ file, text: await readFile(join(ROOT, file), 'utf8') })))
}

test('package.json: dsh.profile.files — массив, элементов нет', async () => {
  const manifest = await readManifest()
  const files = manifest.dsh?.profile?.files
  assert.ok(Array.isArray(files), 'dsh.profile.files — массив')
  // dsh-review работает с живым git-состоянием воркспейса и ничего не хранит
  // на диске: постоянных файлов данных у плагина нет, поэтому список пуст.
  assert.deepEqual(files, [], 'объявлять нечего — постоянных файлов данных нет')

  // Если файл когда-нибудь появится, он должен быть объявлен по схеме.
  for (const entry of files) {
    assert.equal(typeof entry.path, 'string', 'path — строка')
    assert.ok(entry.path.trim() !== '', 'path не пустой')
    assert.ok(MERGE_KINDS.has(entry.merge), `merge из ${[...MERGE_KINDS].join('/')}`)
    assert.ok(Number.isInteger(entry.schema) && entry.schema > 0, 'schema — целое > 0')
    assert.ok(Number.isInteger(entry.limit) && entry.limit > 0, 'limit — целое > 0')
    for (const marker of FORBIDDEN) {
      assert.equal(entry.path.toLowerCase().includes(marker), false, `в пути нет «${marker}»`)
    }
  }
})

test('dsh-review не пишет свои данные на диск', async () => {
  for (const { file, text } of await hostSources()) {
    const match = WRITE_CALL.exec(text)
    assert.equal(match, null, `${file} не пишет файлы (${match?.[0] ?? '—'})`)
    assert.equal(text.includes('homedir('), false, `${file} не строит путь к домашнему каталогу`)
    assert.equal(text.includes("'.dsh'"), false, `${file} не обращается к ~/.dsh`)
  }
})

test('package.json: существующие части dsh сохранены', async () => {
  const manifest = await readManifest()
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.dsh?.client?.immediately, true)
  assert.deepEqual(manifest.dsh.client.inject, [
    '@deepseek-ai/dsh-client-connection',
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-plugin-manager',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-client-ui-workspace',
  ])
})
