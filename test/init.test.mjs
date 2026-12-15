/**
 * Первый коммит (`initRepository`): не должен быть обходом запретов обычного
 * коммита — секреты, опасные пути и лимит файлов проверяются до `git add -A`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { initRepository } from '../lib/changes.mjs'
import { MAX_COMMIT_FILES } from '../lib/git.mjs'

const run = promisify(execFile)

/** Выполнить git в каталоге. */
async function git(dir, args) {
  const result = await run('git', args, { cwd: dir })
  return String(result.stdout ?? '')
}

test('init: обычный проект — репозиторий и первый коммит', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-init-ok-'))
  try {
    await writeFile(join(dir, 'README.md'), '# app\n', 'utf8')
    await mkdir(join(dir, 'src'), { recursive: true })
    await writeFile(join(dir, 'src', 'app.js'), 'export const a = 1\n', 'utf8')

    const result = await initRepository(dir)
    assert.equal(result.ok, true)
    assert.equal(result.already, false)
    const log = await git(dir, ['log', '--pretty=%s'])
    assert.equal(log.trim(), 'первый коммит')
    const tracked = await git(dir, ['ls-files'])
    assert.ok(tracked.includes('README.md'))
    assert.ok(tracked.includes('src/app.js'))

    const again = await initRepository(dir)
    assert.equal(again.ok, true)
    assert.equal(again.already, true, 'повторный вызов не делает новый коммит')
    assert.equal((await git(dir, ['rev-list', '--count', 'HEAD'])).trim(), '1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('init: .env внутри новой папки блокирует первый коммит', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-init-secret-'))
  try {
    await mkdir(join(dir, 'config'), { recursive: true })
    await writeFile(join(dir, 'config', '.env'), 'TOKEN=top-secret\n', 'utf8')
    await writeFile(join(dir, 'app.js'), 'console.log(1)\n', 'utf8')

    const result = await initRepository(dir)
    assert.equal(result.ok, false)
    assert.equal(result.blocked, true)
    assert.match(result.message, /первый коммит не создан/)
    assert.match(result.message, /config\/\.env/)
    assert.match(result.message, /gitignore/)

    // Ничего не добавлено и не закоммичено.
    assert.equal((await git(dir, ['ls-files'])).trim(), '', 'индекс пуст')
    await assert.rejects(() => git(dir, ['rev-parse', '--verify', 'HEAD']), 'коммита нет')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('init: .gitignore скрывает секрет — повторный вызов создаёт коммит', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-init-retry-'))
  try {
    await writeFile(join(dir, '.env'), 'TOKEN=top-secret\n', 'utf8')
    await writeFile(join(dir, 'app.js'), 'console.log(1)\n', 'utf8')

    const first = await initRepository(dir)
    assert.equal(first.ok, false)
    assert.equal(first.blocked, true)

    // Пользователь добавил .gitignore и повторил — репозиторий уже создан,
    // но HEAD ещё нет, поэтому попытка продолжается, а не возвращает already.
    await writeFile(join(dir, '.gitignore'), '.env\n', 'utf8')
    const second = await initRepository(dir)
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.equal(second.already, false)
    const tracked = await git(dir, ['ls-files'])
    assert.ok(tracked.includes('.gitignore'))
    assert.ok(tracked.includes('app.js'))
    assert.ok(!tracked.split(/\r?\n/).includes('.env'), '.env не попал в индекс')
    const log = await git(dir, ['log', '--pretty=%s'])
    assert.equal(log.trim(), 'первый коммит')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('init: опасные пути (node_modules, *.log) блокируют первый коммит', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-init-danger-'))
  try {
    await mkdir(join(dir, 'pkg', 'node_modules', 'dep'), { recursive: true })
    await writeFile(join(dir, 'pkg', 'node_modules', 'dep', 'index.js'), 'x\n', 'utf8')
    await writeFile(join(dir, 'debug.log'), 'log\n', 'utf8')
    await writeFile(join(dir, 'app.js'), 'console.log(1)\n', 'utf8')

    const result = await initRepository(dir)
    assert.equal(result.ok, false)
    assert.equal(result.blocked, true)
    assert.match(result.message, /опасные пути/)
    assert.match(result.message, /node_modules|debug\.log/)
    assert.equal((await git(dir, ['ls-files'])).trim(), '', 'индекс пуст')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test(`init: больше ${MAX_COMMIT_FILES} файлов — первый коммит отклоняется`, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-init-big-'))
  try {
    const many = join(dir, 'many')
    await mkdir(many, { recursive: true })
    await Promise.all(
      Array.from({ length: MAX_COMMIT_FILES + 5 }, (_, index) => writeFile(join(many, `f-${index}.txt`), 'x\n', 'utf8')),
    )

    const result = await initRepository(dir)
    assert.equal(result.ok, false)
    assert.equal(result.blocked, true)
    assert.match(result.message, /лимит 500/)
    assert.equal((await git(dir, ['ls-files'])).trim(), '', 'git add не выполнялся')
    await assert.rejects(() => git(dir, ['rev-parse', '--verify', 'HEAD']), 'коммита нет')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
