import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Минимальный контекст плагина: запоминает регистрации. */
function fakeContext(options = {}) {
  const tools = []
  const routes = []
  return {
    tools: { register: definition => tools.push(definition) },
    connection: { fetch: { register: route => routes.push(route) } },
    effect: (callback) => {
      callback()
      return () => {}
    },
    get: (name) => (name === 'workspaceRegistry' && options.projectDir !== undefined
      ? { list: () => [{ path: options.projectDir }] }
      : undefined),
    credentials: {
      resolve: async () => (options.token === undefined ? { value: '' } : { value: options.token }),
    },
    toolsList: tools,
    routesList: routes,
  }
}

/** Вызвать POST-маршрут с JSON-телом. */
async function callRoute(ctx, path, payload) {
  const route = ctx.routesList.find(item => item.path === path)
  assert.ok(route, `маршрут ${path} не зарегистрирован`)
  const response = await route.fetch(new Request(`http://localhost${path}`, {
    method: 'POST',
    body: JSON.stringify(payload ?? {}),
  }))
  return await response.json()
}

test('index.js регистрирует инструменты и POST-маршруты', async () => {
  const module = await import('../index.js')
  assert.equal(module.name, 'dsh-review')
  const ctx = fakeContext()
  module.apply(ctx)

  const toolNames = ctx.toolsList.map(tool => tool.name).sort()
  assert.deepEqual(toolNames, ['branch_info', 'changes_review', 'git_commit', 'git_push', 'pr_create', 'tests_run'])

  for (const tool of ctx.toolsList) {
    assert.equal(typeof tool.description, 'string', `${tool.name}: описание`)
    assert.equal(tool.parameters?.type, 'object', `${tool.name}: parameters`)
    assert.equal(typeof tool.execute, 'function', `${tool.name}: execute`)
    assert.equal(tool.output?.schema?.type, 'string', `${tool.name}: output.schema`)
    assert.equal(typeof tool.output?.render, 'function', `${tool.name}: output.render`)
    // В DSH 0.2.x у инструмента нет поля run — старый стиль молча не регистрировался.
    assert.equal('run' in tool, false, `${tool.name}: не должно быть run`)
  }

  const commit = ctx.toolsList.find(tool => tool.name === 'git_commit')
  assert.deepEqual(commit.parameters.required, ['message', 'confirm'])
  assert.ok(commit.parameters.properties.dir, 'git_commit: параметр dir')
  const push = ctx.toolsList.find(tool => tool.name === 'git_push')
  assert.deepEqual(push.parameters.required, ['confirm'])
  assert.ok(push.parameters.properties.dir, 'git_push: параметр dir')
  const tests = ctx.toolsList.find(tool => tool.name === 'tests_run')
  assert.equal('required' in tests.parameters, false)
  assert.ok(tests.parameters.properties.dir, 'tests_run: параметр dir')
  assert.ok(tests.parameters.properties.command, 'tests_run: параметр command')
  const branch = ctx.toolsList.find(tool => tool.name === 'branch_info')
  assert.ok(branch.parameters.properties.dir, 'branch_info: параметр dir')
  const pr = ctx.toolsList.find(tool => tool.name === 'pr_create')
  assert.deepEqual(pr.parameters.required, ['title', 'confirm'])
  assert.ok(pr.parameters.properties.dir, 'pr_create: параметр dir')

  const routes = ctx.routesList.map(route => route.path).sort()
  assert.deepEqual(routes, [
    '/api/dsh-review/branch-info',
    '/api/dsh-review/diff',
    '/api/dsh-review/git-commit',
    '/api/dsh-review/git-push',
    '/api/dsh-review/git-status',
    '/api/dsh-review/init',
    '/api/dsh-review/pr-create',
    '/api/dsh-review/projects',
    '/api/dsh-review/revert',
    '/api/dsh-review/state',
    '/api/dsh-review/tests-run',
  ])
  for (const route of ctx.routesList) {
    assert.deepEqual(route.methods, ['POST'], `${route.path}: методы`)
    assert.equal(route.requestBody, 'buffered', `${route.path}: тело`)
    assert.equal(typeof route.fetch, 'function', `${route.path}: fetch`)
  }
})

test('маршрут git-commit без confirm отвечает ok:false', async () => {
  const module = await import('../index.js')
  const ctx = fakeContext()
  module.apply(ctx)
  const route = ctx.routesList.find(item => item.path === '/api/dsh-review/git-commit')
  const response = await route.fetch(new Request('http://localhost/api/dsh-review/git-commit', {
    method: 'POST',
    body: JSON.stringify({ message: 'без подтверждения' }),
  }))
  const payload = await response.json()
  assert.equal(payload.ok, false)
  assert.match(payload.message, /подтвержд/)
})

test('маршрут git-push без confirm отвечает ok:false', async () => {
  const module = await import('../index.js')
  const ctx = fakeContext()
  module.apply(ctx)
  const route = ctx.routesList.find(item => item.path === '/api/dsh-review/git-push')
  const response = await route.fetch(new Request('http://localhost/api/dsh-review/git-push', {
    method: 'POST',
    body: JSON.stringify({}),
  }))
  const payload = await response.json()
  assert.equal(payload.ok, false)
  assert.match(payload.message, /подтвержд/)
})

test('инструменты git_commit и git_push требуют confirm:true', async () => {
  const module = await import('../index.js')
  const ctx = fakeContext()
  module.apply(ctx)
  const commit = ctx.toolsList.find(tool => tool.name === 'git_commit')
  const push = ctx.toolsList.find(tool => tool.name === 'git_push')
  await assert.rejects(() => commit.execute({ message: 'x', confirm: false }), /подтвержд/)
  await assert.rejects(() => push.execute({ confirm: false }), /подтвержд/)
})

test('маршрут projects возвращает каталоги с тестами', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-projects-'))
  try {
    await mkdir(join(dir, 'app'), { recursive: true })
    await writeFile(
      join(dir, 'app', 'package.json'),
      JSON.stringify({ name: 'app', scripts: { test: 'node --test' } }),
      'utf8',
    )
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/projects', {})
    assert.equal(payload.ok, true)
    assert.equal(payload.dir, dir)
    assert.equal(payload.candidates.length, 1)
    assert.equal(payload.candidates[0].rel, 'app')
    assert.equal(payload.candidates[0].label, 'app')
    assert.equal(payload.candidates[0].kind, 'npm')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('state и diff читают выбранный подкаталог, а не корень воркспейса', async () => {
  const root = await mkdtemp(join(tmpdir(), 'review-route-selected-'))
  try {
    const app = join(root, 'app')
    await mkdir(app, { recursive: true })
    await run('git', ['init', '-q', '-b', 'main'], { cwd: app })
    await run('git', ['config', 'user.name', 'test'], { cwd: app })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: app })
    await writeFile(join(app, 'a.txt'), 'one\n', 'utf8')
    await run('git', ['add', '.'], { cwd: app })
    await run('git', ['commit', '-q', '-m', 'init'], { cwd: app })
    await writeFile(join(app, 'a.txt'), 'two\n', 'utf8')

    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: root })
    module.apply(ctx)

    const rootOnly = await callRoute(ctx, '/api/dsh-review/state', {})
    assert.equal(rootOnly.ok, false, 'корень без .git не должен выдаваться за выбранный проект')
    assert.match(rootOnly.message, /git-репозиторием/i)

    const state = await callRoute(ctx, '/api/dsh-review/state', { dir: 'app' })
    assert.equal(state.ok, true)
    assert.equal(state.rel, 'app')
    assert.deepEqual(state.files.map(file => file.path), ['a.txt'])
    assert.equal(state.total, 1)

    const diff = await callRoute(ctx, '/api/dsh-review/diff', { dir: 'app', path: 'a.txt' })
    assert.equal(diff.ok, true)
    assert.ok(diff.lines.some(entry => entry.kind === 'add' && entry.line.includes('+two')))
    assert.ok(diff.lines.some(entry => entry.kind === 'del' && entry.line.includes('-one')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('init с dir создаёт репозиторий в выбранном каталоге, а не в корне', async () => {
  const root = await mkdtemp(join(tmpdir(), 'review-route-init-selected-'))
  try {
    const app = join(root, 'app')
    await mkdir(app, { recursive: true })
    await writeFile(join(app, 'app.js'), 'export const value = 1\n', 'utf8')
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: root })
    module.apply(ctx)

    const result = await callRoute(ctx, '/api/dsh-review/init', { dir: 'app', confirm: true })
    assert.equal(result.ok, true)
    await access(join(app, '.git'))
    await assert.rejects(() => access(join(root, '.git')), 'корень воркспейса не должен становиться репозиторием')

    const outside = await callRoute(ctx, '/api/dsh-review/init', { dir: '..', confirm: true })
    assert.equal(outside.ok, false)
    assert.match(outside.message, /вне рабочего пространства/i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('changes_review принимает dir и показывает файлы подпроекта', async () => {
  const root = await mkdtemp(join(tmpdir(), 'review-tool-dir-'))
  try {
    const app = join(root, 'app')
    await mkdir(app, { recursive: true })
    await run('git', ['init', '-q', '-b', 'main'], { cwd: app })
    await run('git', ['config', 'user.name', 'test'], { cwd: app })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: app })
    await writeFile(join(app, 'a.txt'), 'one\n', 'utf8')
    await run('git', ['add', '.'], { cwd: app })
    await run('git', ['commit', '-q', '-m', 'init'], { cwd: app })
    await writeFile(join(app, 'a.txt'), 'two\n', 'utf8')

    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: root })
    module.apply(ctx)
    const tool = ctx.toolsList.find(item => item.name === 'changes_review')
    assert.ok(tool, 'changes_review зарегистрирован')
    assert.equal(tool.parameters.properties.dir.type, 'string')
    const text = await tool.execute({ dir: 'app' })
    assert.match(String(text), /a\.txt/)
    await assert.rejects(() => tool.execute({}), /git-репозиторием/i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('маршрут tests-run запускает команду в каталоге проекта', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-tests-'))
  try {
    await writeFile(join(dir, 'ok.js'), "console.log('ROUTE-TESTS-OK')\n", 'utf8')
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/tests-run', { dir: '.', command: 'node ok.js', timeoutSec: 60 })
    assert.equal(payload.ok, true)
    assert.equal(payload.dir, '.')
    assert.equal(payload.command, 'node ok.js')
    assert.equal(payload.exitCode, 0)
    assert.ok(payload.output.includes('ROUTE-TESTS-OK'))
    assert.equal(typeof payload.durationMs, 'number')
    assert.equal(typeof payload.truncated, 'boolean')
    assert.ok(payload.passed === null || typeof payload.passed === 'number')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('маршрут tests-run без dir при нескольких кандидатах возвращает needsChoice', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-choice-'))
  try {
    for (const name of ['a', 'b']) {
      await mkdir(join(dir, name), { recursive: true })
      await writeFile(
        join(dir, name, 'package.json'),
        JSON.stringify({ name, scripts: { test: 'node --test' } }),
        'utf8',
      )
    }
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/tests-run', {})
    assert.equal(payload.ok, false)
    assert.equal(payload.needsChoice, true)
    assert.equal(payload.candidates.length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('маршрут git-status возвращает репозиторий и файлы выбранного каталога', async () => {  const dir = await mkdtemp(join(tmpdir(), 'review-route-git-status-'))
  try {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    await run('git', ['config', 'user.name', 'test'], { cwd: dir })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    await writeFile(join(dir, 'app.js'), 'const value = 1\n', 'utf8')
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/git-status', { dir: '.' })
    assert.equal(payload.ok, true)
    assert.equal(payload.repo, '.')
    assert.equal(payload.branch, 'main')
    assert.deepEqual(payload.files, ['app.js'])
    assert.equal(payload.total, 1)
    assert.deepEqual(payload.warnings, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('маршрут git-commit делает коммит после confirm:true', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-commit-'))
  try {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    await run('git', ['config', 'user.name', 'test'], { cwd: dir })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    await writeFile(join(dir, 'app.js'), 'const value = 1\n', 'utf8')
    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/git-commit', {
      dir: '.',
      message: 'route commit',
      paths: 'all',
      confirm: true,
    })
    assert.equal(payload.ok, true)
    assert.equal(payload.repo, '.')
    assert.equal(payload.branch, 'main')
    assert.ok(payload.files.includes('app.js'))
    assert.equal(typeof payload.hash, 'string')
    const log = await run('git', ['log', '-1', '--pretty=%s'], { cwd: dir })
    assert.equal(String(log.stdout).trim(), 'route commit')

    const push = await callRoute(ctx, '/api/dsh-review/git-push', { confirm: false })
    assert.equal(push.ok, false)
    assert.match(push.message, /подтвержд/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('маршрут branch-info возвращает ветку выбранного каталога', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-branch-'))
  try {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    await run('git', ['config', 'user.name', 'test'], { cwd: dir })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    await writeFile(join(dir, 'app.js'), 'const value = 1\n', 'utf8')
    await run('git', ['add', '.'], { cwd: dir })
    await run('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
    await run('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], { cwd: dir })

    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const payload = await callRoute(ctx, '/api/dsh-review/branch-info', { dir: '.' })
    assert.equal(payload.ok, true)
    assert.equal(payload.branch, 'main')
    assert.equal(payload.baseBranch, 'main')
    assert.equal(payload.github.owner, 'acme')
    assert.equal(payload.github.repo, 'app')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('маршрут pr-create без confirm и без токена отвечает понятной ошибкой', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-route-pr-'))
  try {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    await run('git', ['config', 'user.name', 'test'], { cwd: dir })
    await run('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    await writeFile(join(dir, 'app.js'), 'const value = 1\n', 'utf8')
    await run('git', ['add', '.'], { cwd: dir })
    await run('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
    await run('git', ['remote', 'add', 'origin', 'https://github.com/acme/app.git'], { cwd: dir })

    const module = await import('../index.js')
    const ctx = fakeContext({ projectDir: dir })
    module.apply(ctx)
    const noConfirm = await callRoute(ctx, '/api/dsh-review/pr-create', { dir: '.', title: 'x' })
    assert.equal(noConfirm.ok, false)
    assert.match(noConfirm.message, /подтвержд/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
