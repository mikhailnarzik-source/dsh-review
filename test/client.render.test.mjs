/**
 * Проверки рендера страницы плагина (слот `plugins.detail.section`) в едином
 * стиле DSH: контент по центру (maxWidth 960), шапка с иконкой и статус-чипом,
 * карточки-секции, единая система кнопок и чипов (спека
 * `.tools/plugin-design-spec-v2.md`), карточка «Проект» одной колонкой,
 * список файлов и адаптив 1280/1024/768/480; цвета — только токены темы.
 *
 * `client.js` исполняется в vm с поддельным `window.__ModuleLoader__` и
 * минимальным React: настоящий браузер для проверки разметки не нужен.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const PLUGIN = 'dsh-review'

/** Поддельный React: хуки отдают начальные значения или заданные тестом. */
function makeReact(states = []) {
  let index = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const value = index < states.length
        ? states[index]
        : (typeof initial === 'function' ? initial() : initial)
      index += 1
      return [value, () => {}]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
}

function loadClient() {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    console,
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' })
  assert.ok(registration !== undefined, 'client.js не вызвал window.__ModuleLoader__.load')
  return registration
}

function makeContext() {
  const locales = []
  const slots = []
  const ctx = {
    locale: {
      register(namespace, dictionaries) { locales.push({ namespace, dictionaries }) },
      bind() { return (key) => `t:${key}` },
    },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
  }
  return { ctx, locales, slots }
}

/** Отрисовать секцию страницы плагина и развернуть все функциональные компоненты. */
function renderDetail(states = []) {
  const registration = loadClient()
  const module = registration.factory((name) => {
    if (name === 'react') return makeReact(states)
    throw new Error(`неожиданный require: ${name}`)
  })
  const { ctx, locales, slots } = makeContext()
  module.apply(ctx)
  const section = slots.find((item) => item.options.name === 'plugins.detail.section')
  assert.ok(section, 'секция plugins.detail.section не зарегистрирована')
  const tree = section.component({ subject: { kind: 'bundle', pkg: { name: PLUGIN } } })
  return { ...survey(tree), locales }
}

/** Обойти дерево: вернуть элементы и тексты, попутно раскрывая компоненты. */
function survey(node, acc = { nodes: [], texts: [] }) {
  if (node === null || node === undefined || node === false || node === true) return acc
  if (typeof node === 'string' || typeof node === 'number') {
    acc.texts.push(String(node))
    return acc
  }
  if (Array.isArray(node)) {
    for (const item of node) survey(item, acc)
    return acc
  }
  if (typeof node !== 'object') return acc
  if (typeof node.type === 'function') {
    survey(node.type({ ...(node.props ?? {}), children: node.children }), acc)
    return acc
  }
  acc.nodes.push(node)
  for (const child of node.children ?? []) survey(child, acc)
  return acc
}

/** Текст внутри одного элемента (без подъёма к родителям). */
function textsOf(node, out = []) {
  for (const child of node.children ?? []) {
    if (typeof child === 'string' || typeof child === 'number') out.push(String(child))
    else if (child !== null && typeof child === 'object') textsOf(child, out)
  }
  return out
}

/** Все <style> страницы одним текстом. */
function pageCss(nodes) {
  return nodes
    .filter((node) => node.type === 'style')
    .flatMap((node) => node.children)
    .join('\n')
}

/** Все чипы-статусы страницы в порядке появления. */
function chips(nodes) {
  return nodes.filter(
    (node) => typeof node.props?.className === 'string'
      && node.props.className.split(' ')[0] === 'dshrv-page-chip',
  )
}

/** Чип по подписи (текст внутри одного элемента). */
function chipByText(nodes, label) {
  return chips(nodes).find((node) => textsOf(node).join('').trim() === label)
}

/** Хук-состояния по порядку: 18 useState в ChangesCard. */
function statesWith(overrides = {}) {
  const base = [
    true, // open
    null, // state
    false, // loading
    '', // error
    null, // selected
    [], // diff
    '', // confirm
    '', // notice
    '', // action
    null, // actionResult
    null, // pending
    [], // projects
    '', // selectedDir
    false, // projectsReady
    '', // projectsError
    null, // branchInfo
    '', // branchError
    null, // prPending
  ]
  for (const [index, value] of Object.entries(overrides)) base[Number(index)] = value
  return base
}

const PROJECT_CANDIDATES = [
  { rel: '.publish/dsh-review', label: 'dsh-review' },
  { rel: '.', label: 'workspace' },
]

/** Состояние «есть из чего выбирать и всё загружено»: каталог, ветка, файлы. */
function loadedStates(overrides = {}) {
  return statesWith({
    1: {
      total: 2,
      added: 10,
      removed: 3,
      files: [
        { path: 'src/a.js', kind: 'modified', added: 5, removed: 1 },
        { path: 'b.js', kind: 'untracked', added: 1, removed: 0 },
      ],
    },
    11: PROJECT_CANDIDATES,
    12: '.publish/dsh-review',
    13: true,
    15: { ok: true, branch: 'main', ahead: 1, behind: 0 },
    ...overrides,
  })
}

test('страница: центрированный контейнер maxWidth 960 и адаптив 1280/1024/768/480', () => {
  const { nodes } = renderDetail()
  const page = nodes.find((node) => node.props?.style?.maxWidth === 960)
  assert.ok(page, 'нет контейнера maxWidth 960')
  const style = page.props.style
  assert.equal(style.width, '100%')
  assert.equal(style.margin, '0 auto')
  assert.equal(style.padding, '24px 28px 40px')
  assert.equal(style.boxSizing, 'border-box')
  assert.equal(style.display, 'flex')
  assert.equal(style.flexDirection, 'column')
  assert.equal(style.gap, 16)

  const css = pageCss(nodes)
  // Четыре контрольные ширины: у каждой — свои правила, страница не вылезает.
  for (const width of [1024, 900, 768, 640, 480]) {
    assert.match(css, new RegExp(`@media \\(max-width: ${width}px\\)`), `нет правил для ${width} px`)
  }
  assert.match(css, /@media \(max-width: 480px\)\{[^}]*\.dshrv-page\{padding:14px 12px 24px/)
  assert.match(css, /@media \(max-width: 640px\)\{[^}]*\.dshrv-page\{padding:16px 14px 28px/)
  assert.match(css, /@media \(max-width: 768px\)\{[^}]*\.dshrv-page\{padding:18px 16px 32px/)
  assert.match(css, /@media \(max-width: 1024px\)\{[^}]*\.dshrv-page\{padding:22px 24px 38px/)
  // Карточка «Проект» — одна колонка: сетки auto-fit больше нет.
  assert.doesNotMatch(css, /dshrv-page-grid/, 'старая сетка «Проекта» не должна использоваться')
  assert.match(css, /\.dshrv-page-project\{display:flex;flex-direction:column;/)
})

test('шапка: иконка 52, заголовок 20/600, чип-кнопка 32 и «Обновить»', () => {
  const { nodes, texts } = renderDetail()
  const icon = nodes.find((node) => node.props?.style?.width === 52 && node.props?.style?.height === 52)
  assert.ok(icon, 'нет квадрата-иконки 52×52')
  assert.equal(icon.props.style.borderRadius, 14)
  assert.ok(texts.includes('📝'), 'в иконке нет эмодзи')

  const title = nodes.find((node) => node.type === 'h1')
  assert.ok(title, 'нет заголовка h1')
  assert.equal(title.props.style.fontSize, 20)
  assert.equal(title.props.style.fontWeight, 600)
  assert.ok(textsOf(title).includes('t:heading'))

  const chip = chipByText(nodes, 't:statusIdle')
  assert.ok(chip, 'нет статус-чипа в шапке')
  const chipStyle = chip.props.style
  assert.equal(chipStyle.display, 'inline-flex')
  assert.equal(chipStyle.height, 32, 'чип в шапке — 32 px, как маленькая кнопка')
  assert.equal(chipStyle.borderRadius, 10)
  assert.equal(chipStyle.padding, '0 12px')
  assert.match(chipStyle.border, /^1px solid /)
  assert.equal(chipStyle.fontSize, 12.5)
  assert.equal(chipStyle.fontWeight, 600)
  assert.equal(chipStyle.gap, 6)
  assert.equal(chipStyle.whiteSpace, 'nowrap')
  assert.equal(chipStyle.color, 'var(--dsw-alias-label-secondary)', 'нейтральный тон — токен темы')
  assert.equal(chip.props.role, 'status')

  const dot = (chip.children ?? []).find((child) => child.props?.className === 'dshrv-page-chip-dot')
  assert.ok(dot, 'у чипа нет точки-индикатора')
  assert.equal(dot.props.style.width, 6)
  assert.equal(dot.props.style.height, 6)
  assert.equal(dot.props.style.borderRadius, '50%')

  const refresh = nodes.find(
    (node) => node.type === 'button' && textsOf(node).includes('t:refresh'),
  )
  assert.ok(refresh, 'нет кнопки «Обновить» в шапке')
  assert.equal(refresh.props.style.height, 32)
  assert.equal(refresh.props.style.borderRadius, 10)
  assert.equal(refresh.props.style.padding, '0 14px')
  assert.equal(refresh.props.style.background, 'transparent')
  assert.equal(typeof refresh.props.onClick, 'function')
  assert.equal(refresh.props.title, 't:refreshHint', 'у «Обновить» есть подсказка title')
  assert.equal(refresh.props['aria-label'], 't:refresh', 'у «Обновить» есть aria-label')
})

test('чипы-статусы шапки: 32 px и тон по смыслу (success / warn / error / neutral)', () => {
  const cases = [
    { states: {}, tone: 'neutral', label: 't:statusIdle' },
    { states: { 2: true }, tone: 'warn', label: 't:loading' },
    { states: { 1: { total: 2, added: 1, removed: 0, files: [] } }, tone: 'warn', label: 't:statusChanges: 2' },
    { states: { 1: { total: 0, added: 0, removed: 0, files: [] } }, tone: 'success', label: 't:statusClean' },
    { states: { 3: 'нет git' }, tone: 'error', label: 't:statusError' },
  ]
  for (const item of cases) {
    const { nodes } = renderDetail(statesWith(item.states))
    const chip = chipByText(nodes, item.label)
    assert.ok(chip, `нет чипа «${item.label}»`)
    assert.match(chip.props.className, new RegExp(`dshrv-page-chip-${item.tone}$`), `${item.label}: тон ${item.tone}`)
    assert.equal(chip.props.style.height, 32)
    if (item.tone !== 'neutral') {
      assert.match(chip.props.style.background, /^color-mix\(in srgb, ?var\(--dsw-alias-state-/, `${item.label}: мягкая заливка`)
      assert.match(chip.props.style.border, /^1px solid color-mix\(in srgb, ?var\(--dsw-alias-state-/)
    }
    const dot = (chip.children ?? []).find((child) => child.props?.className === 'dshrv-page-chip-dot')
    assert.ok(dot, `${item.label}: нет точки`)
    assert.equal(dot.props.style.width, 6)
  }
})

test('карточка «Проект»: колонка, подпись отдельным блоком, select на всю ширину', () => {
  const { nodes } = renderDetail(loadedStates())

  const project = nodes.find((node) => node.props?.className === 'dshrv-page-project')
  assert.ok(project, 'нет колонки «Проекта»')
  assert.equal(project.props.style.display, 'flex')
  assert.equal(project.props.style.flexDirection, 'column')
  assert.equal(project.props.style.minWidth, 0)
  assert.equal(project.props.style.gap, 12)

  const label = nodes.find((node) => node.props?.className === 'dshrv-page-project-field')
  assert.ok(label, 'нет блока подписи «Каталог»')
  assert.equal(label.type, 'label')
  assert.equal(label.props.style.display, 'flex')
  assert.equal(label.props.style.flexDirection, 'column', 'подпись и поле — колонкой, а не строкой')
  assert.equal(label.props.style.minWidth, 0)
  assert.equal(label.props.style.width, '100%')
  assert.equal(label.props.style.gap, 6)

  const [labelText, select] = label.children
  assert.equal(labelText.type, 'span')
  assert.equal(labelText.props.className, 'dshrv-page-project-label')
  assert.equal(textsOf(labelText).join(''), 't:projectDirLabel')
  assert.equal(labelText.props.style.whiteSpace, 'nowrap', 'подпись не переносится')
  assert.equal(labelText.props.style.overflowWrap, 'normal', 'короткое слово не рвётся посередине')
  assert.equal(labelText.props.style.wordBreak, 'normal')

  assert.equal(select.type, 'select', 'select — отдельный элемент после подписи')
  const selectStyle = select.props.style
  assert.equal(selectStyle.width, '100%', 'select на всю ширину')
  assert.equal(selectStyle.maxWidth, '100%')
  assert.equal(selectStyle.minWidth, 0)
  assert.equal(selectStyle.height, 34)
  assert.equal(selectStyle.boxSizing, 'border-box')
  assert.equal(select.props.value, '.publish/dsh-review')
  assert.equal((select.children ?? []).length, PROJECT_CANDIDATES.length, 'в списке все каталоги')

  // Порядок в колонке: подпись с полем → чип ветки → кнопки.
  const children = project.children
  assert.equal(children[0], label)
  assert.equal(typeof children[1].type, 'function', 'после поля идёт чип ветки')
  assert.equal(children[children.length - 1].props?.className, 'dshrv-page-actions')
  assert.ok(
    nodes.every((node) => node.props?.style?.display !== 'grid'),
    'колонка «Проекта» не должна быть сеткой',
  )
})

test('карточка «Проект»: чип ветки 32 и две кнопки 36/10 в один ряд', () => {
  const { nodes } = renderDetail(loadedStates())

  const branch = chipByText(nodes, 't:branchLinePrefix: main · 1↑/0↓')
  assert.ok(branch, 'нет чипа «Ветка: main · 1↑/0↓»')
  assert.match(branch.props.className, /chips?-info$|dshrv-page-chip-info$/)
  assert.equal(branch.props.style.height, 32, 'чип в секции — 32 px, как в шапке')
  assert.equal(branch.props.style.borderRadius, 10)
  assert.equal(branch.props.style.alignSelf, 'flex-start', 'чип не растягивается на всю карточку')

  const actions = nodes.find((node) => node.props?.className === 'dshrv-page-actions')
  assert.ok(actions, 'нет строки действий «Проекта»')
  assert.equal(actions.props.style.display, 'flex')
  assert.equal(actions.props.style.flexWrap, 'wrap', 'кнопки переносятся')
  assert.equal(actions.props.style.gap, 8)
  assert.equal(actions.props.style.minWidth, 0)

  // На виду два действия: тесты (secondary) и коммит+push (primary). Создание PR — в «Дополнительно».
  const buttons = (actions.children ?? []).filter((child) => child.type === 'button')
  assert.equal(buttons.length, 2, 'в «Проекте» ровно две кнопки в одном ряду')
  const labels = buttons.map((button) => textsOf(button).join(''))
  assert.deepEqual(labels, ['t:runTests', 't:commitPush'])
  assert.equal(buttons[0].props.className, 'dshrv-page-button', 'тесты — secondary')
  assert.equal(buttons[1].props.className, 'dshrv-page-primary', 'коммит+push — один primary CTA')
  assert.match(String(buttons[1].props.style.background), /brand-primary\) 18%/, 'primary — мягкая заливка brand')
  for (const button of buttons) {
    assert.equal(button.props.style.height, 36)
    assert.equal(button.props.style.borderRadius, 10)
    assert.equal(button.props.style.padding, '0 14px')
    assert.equal(button.props.style.whiteSpace, 'nowrap')
    assert.equal(button.props.style.width, undefined, 'ширина кнопки — по тексту')
    assert.equal(typeof button.props.onClick, 'function')
  }

  const css = pageCss(nodes)
  assert.match(css, /\.dshrv-page-actions\{[^}]*flex-wrap:wrap/)
  // На узком экране кнопки растягиваются: 640 px — по две в ряд, 480 px — по одной.
  assert.match(css, /@media \(max-width: 640px\)\{.*\.dshrv-page-actions \.dshrv-page-button\{flex:1 1 calc\(50% - 4px\)/)
  assert.match(css, /@media \(max-width: 480px\)\{.*\.dshrv-page-actions \.dshrv-page-button\{flex:1 1 100%/)
})

test('«Дополнительно»: создание PR свёрнуто, на виду статус и основное действие', () => {
  const { nodes, texts } = renderDetail(loadedStates())
  const toggle = nodes.find((node) => node.props?.className === 'dshrv-page-acc-toggle')
  assert.ok(toggle, 'нет свёрнутого блока «Дополнительно»')
  assert.equal(toggle.props['aria-expanded'], 'false', 'по умолчанию свёрнуто')
  assert.equal(toggle.props.title, 't:advancedTitle')
  assert.equal(toggle.props.style.height, 32, 'кнопка-заголовок — 32 px')
  assert.equal(toggle.props.style.borderRadius, 10)
  const body = nodes.find((node) => node.props?.className === 'dshrv-page-acc-body')
  assert.ok(body, 'тело свёрнутого блока')
  assert.equal(body.props.hidden, true, 'тело скрыто атрибутом hidden')
  assert.ok(textsOf(body).includes('t:advancedHint'), 'подсказка свёрнута')
  const createPr = nodes.find((node) => node.type === 'button' && textsOf(node).join('') === 't:createPr')
  assert.ok(createPr, 'кнопка «Создать PR» внутри «Дополнительно»')
  assert.equal(createPr.props.title, 't:createPrHint')
  assert.equal(createPr.props['aria-label'], 't:createPrHint')
  // Статус проверки и основное действие остаются на виду.
  assert.ok(chips(nodes).length >= 1, 'статус-чипы на виду')
  assert.ok(nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:commitPush'), 'основное действие на виду')
  assert.ok(texts.includes('t:advancedTitle'), 'подпись «Дополнительно»')
})

test('чипы-кнопки: 32 px (и в шапке, и в секциях), радиус 10, padding 0 12, шрифт 600 12.5', () => {
  const { nodes } = renderDetail(loadedStates())
  const list = chips(nodes)
  assert.equal(list.length, 5, 'чипы: шапка, ветка, сводка, два вида файлов')

  const header = list[0]
  assert.equal(header.props.style.height, 32)
  for (const chip of list.slice(1)) {
    assert.equal(chip.props.style.height, 32, 'чипы внутри секций — 32 px, как в шапке')
  }

  for (const chip of list) {
    const style = chip.props.style
    assert.equal(style.display, 'inline-flex')
    assert.equal(style.alignItems, 'center')
    assert.equal(style.gap, 6)
    assert.equal(style.borderRadius, 10)
    assert.equal(style.padding, '0 12px')
    assert.match(style.border, /^1px solid /)
    assert.equal(style.fontSize, 12.5)
    assert.equal(style.fontWeight, 600)
    assert.equal(style.lineHeight, 1)
    assert.equal(style.whiteSpace, 'nowrap')
    assert.equal(style.boxSizing, 'border-box')
    assert.equal(style.maxWidth, '100%')
    const dot = (chip.children ?? []).find((child) => child.props?.className === 'dshrv-page-chip-dot')
    assert.ok(dot, 'у каждого чипа есть точка-индикатор слева')
    assert.equal(dot.props.style.width, 6)
    assert.equal(dot.props.style.height, 6)
    const text = (chip.children ?? [])[1]
    assert.equal(text.props.className, 'dshrv-page-chip-text')
    assert.equal(text.props.style.overflow, 'hidden', 'длинная подпись чипа обрезается, а не ломает строку')
  }

  // Цвета по смыслу: сводка изменений — warn, успешный файл — success.
  assert.match(chipByText(nodes, '2 t:filesCount · +10 / −3').props.className, /dshrv-page-chip-warn$/)
  const css = pageCss(nodes)
  assert.match(css, /\.dshrv-page-chip\{[^}]*overflow-wrap:normal/)
  assert.doesNotMatch(css, /border-radius:999/)
})

test('чипы вида файла: подпись и тон по смыслу', () => {
  const { nodes } = renderDetail(statesWith({
    1: {
      total: 6,
      added: 10,
      removed: 3,
      files: [
        { path: 'a.js', kind: 'modified', added: 1, removed: 0 },
        { path: 'b.js', kind: 'untracked', added: 1, removed: 0 },
        { path: 'c.js', kind: 'conflict', added: 0, removed: 0 },
        { path: 'd.js', kind: 'staged', added: 0, removed: 0 },
        { path: 'e.js', kind: 'deleted', added: 0, removed: 1 },
        { path: 'f.js', kind: 'renamed', added: 0, removed: 0 },
      ],
    },
    13: true,
  }))
  const expected = [
    ['t:modified', 'warn'],
    ['t:untracked', 'success'],
    ['t:conflict', 'error'],
    ['t:staged', 'info'],
    ['t:deleted', 'error'],
    ['t:renamed', 'info'],
  ]
  for (const [label, tone] of expected) {
    const chip = chipByText(nodes, label)
    assert.ok(chip, `нет чипа «${label}»`)
    assert.match(chip.props.className, new RegExp(`dshrv-page-chip-${tone}$`), `${label}: тон ${tone}`)
    assert.equal(chip.props.style.height, 32)
    assert.equal(chip.props.style.borderRadius, 10)
  }
})

test('единая система кнопок: 36/32, радиус 10, мягкие заливки, нет белого на белом', () => {
  // Ветка ошибки: danger-кнопка подтверждения git init.
  const errorBranch = renderDetail(statesWith({ 3: 'проект не является git-репозиторием', 6: '__init__' }))
  // Ветка PR: primary-кнопка подтверждения.
  const prBranch = renderDetail(statesWith({
    2: false,
    17: { title: 'Заголовок', body: '', base: 'main', head: 'feature', github: { repo: 'owner/repo' } },
  }))

  for (const { nodes, label } of [errorBranch, prBranch]) {
    for (const button of nodes.filter((node) => node.type === 'button')) {
      const style = button.props.style ?? {}
      assert.ok([32, 36].includes(style.height), `${label}: высота кнопки 32 или 36, а не ${style.height}`)
      assert.equal(style.borderRadius, 10, `${label}: радиус кнопки 10`)
      assert.equal(style.display, 'inline-flex', `${label}: кнопка — inline-flex`)
      assert.equal(style.fontWeight, 600, `${label}: кнопка — 600`)
      assert.equal(style.fontSize, 12.5, `${label}: кнопка — 12.5`)
      assert.equal(style.whiteSpace, 'nowrap', `${label}: подпись не переносится`)
      if (textsOf(button).join('').trim() !== '') {
        assert.equal(style.width, undefined, `${label}: нет фиксированной ширины`)
        assert.equal(style.minWidth, undefined, `${label}: нет фиксированной min-width`)
      }
      assert.doesNotMatch(String(style.color ?? ''), /#fff|#ffffff|label-primary-inverted/i, `${label}: нет белого текста`)
    }
  }

  const primary = prBranch.nodes.find(
    (node) => node.type === 'button' && textsOf(node).includes('t:confirm'),
  )
  assert.ok(primary, 'нет primary-кнопки подтверждения PR')
  assert.match(String(primary.props.style.background), /color-mix\(in srgb, ?var\(--dsw-alias-brand-primary\) 18%, ?transparent\)/)
  assert.match(String(primary.props.style.border), /color-mix\(in srgb, ?var\(--dsw-alias-brand-primary\) 55%, ?transparent\)/)
  assert.equal(primary.props.style.color, 'var(--dsw-alias-brand-primary)')

  const danger = errorBranch.nodes.find(
    (node) => node.type === 'button' && textsOf(node).includes('t:yes'),
  )
  assert.ok(danger, 'нет danger-кнопки')
  assert.equal(danger.props.style.background, 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)')
  assert.equal(danger.props.style.color, 'var(--dsw-alias-state-error-primary)')

  const css = pageCss(errorBranch.nodes)
  assert.match(css, /\.dshrv-page-primary:hover:not\(:disabled\)/, 'есть hover у primary')
  assert.match(css, /\.dshrv-page-danger:hover:not\(:disabled\)/, 'есть hover у danger')
  assert.doesNotMatch(css, /#fff|#ffffff/i, 'в CSS нет белого текста')
})

test('изменения: чип-сводка 32, строки списка и empty state', () => {
  const withFiles = renderDetail(loadedStates())
  const summary = chipByText(withFiles.nodes, '2 t:filesCount · +10 / −3')
  assert.ok(summary, 'нет чипа-сводки в секции «Изменения»')
  assert.equal(summary.props.style.height, 32)
  assert.match(summary.props.className, /dshrv-page-chip-warn$/)

  const rows = withFiles.nodes.filter((node) => node.props?.className === 'dshrv-page-file')
  assert.equal(rows.length, 2, 'строки списка файлов не отрисованы')
  assert.equal(typeof rows[0].props.onClick, 'function')
  assert.ok(withFiles.texts.includes('src/a.js'))
  assert.ok(withFiles.texts.includes('b.js'))
  assert.ok(withFiles.texts.includes('t:modified'))
  assert.ok(withFiles.texts.includes('t:untracked'))

  const clean = renderDetail(statesWith({
    1: { total: 0, added: 0, removed: 0, files: [] },
    13: true,
  }))
  const cleanChip = chipByText(clean.nodes, 't:statusClean')
  assert.ok(cleanChip, 'чип не показывает «Чисто»')
  assert.match(cleanChip.props.className, /dshrv-page-chip-success$/)
  const cleanSummary = chipByText(clean.nodes, '0 t:filesCount · +0 / −0')
  assert.ok(cleanSummary, 'нет сводки «Чисто»')
  assert.match(cleanSummary.props.className, /dshrv-page-chip-success$/)
  assert.ok(clean.texts.includes('t:empty'), 'нет текста пустого состояния')
  assert.ok(clean.texts.includes('t:emptyHint'), 'нет подсказки пустого состояния')
  const emptyIcon = clean.nodes.find((node) => node.props?.style?.fontSize === 32)
  assert.ok(emptyIcon, 'нет иконки пустого состояния')
})

test('цвета: только токены темы, жёстких hex и белого текста нет', () => {
  const { nodes } = renderDetail(loadedStates())
  const styles = nodes
    .map((node) => node.props?.style)
    .filter((style) => style !== undefined && style !== null)
  const dump = JSON.stringify(styles)
  assert.doesNotMatch(dump, /#[0-9a-fA-F]{3,8}\b/, 'в стилях есть жёсткий hex-цвет')
  assert.doesNotMatch(dump, /label-primary-inverted/, 'нет белого текста через label-primary-inverted')
  assert.match(dump, /var\(--dsw-alias-/, 'в стилях нет токенов темы')
})

test('свёрнутое состояние: только шапка, без карточек', () => {
  const { nodes } = renderDetail(statesWith({ 0: false }))
  assert.ok(nodes.some((node) => node.props?.style?.maxWidth === 960), 'страница осталась')
  assert.equal(
    nodes.filter((node) => node.type === 'section' && node.props?.style?.borderRadius === 14).length,
    0,
    'в свёрнутом виде карточки не показываются',
  )
})

test('неполный ответ /state: в чипах 0, а не undefined', () => {
  const { nodes, texts } = renderDetail(statesWith({
    1: { files: [{ path: 'x.js', kind: 'modified' }] },
    13: true,
  }))
  assert.equal(texts.join(' ').includes('undefined'), false, 'в текстах страницы остался undefined')
  assert.equal(JSON.stringify(nodes.map((node) => node.children)).includes('undefined'), false, 'в разметке остался undefined')
  const summary = chipByText(nodes, '0 t:filesCount · +0 / −0')
  assert.ok(summary, 'нет сводки с нулями вместо undefined')
  assert.match(summary.props.className, /dshrv-page-chip-success$/)
  assert.ok(texts.includes('+0 / −0'), 'в строке файла нули вместо undefined')
  assert.ok(chipByText(nodes, 't:statusClean'), 'шапка не показала «Чисто»')
})

test('подсказки шапки и justify у абзацев', () => {
  const { nodes } = renderDetail()
  const chip = chips(nodes)[0]
  assert.equal(chip.props.title, 't:statusHint: t:statusIdle', 'у статус-чипа подсказка с расшифровкой')
  const subtitle = nodes.find((node) => node.type === 'p')
  assert.ok(subtitle, 'нет подзаголовка страницы')
  assert.equal(subtitle.props.style.textAlign, 'justify')
  assert.equal(subtitle.props.style.hyphens, 'auto')
})

test('словари en и ru содержат одинаковые ключи', () => {
  const { locales } = renderDetail()
  const dictionaries = locales[0].dictionaries
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'ru'])
  assert.deepEqual(
    Object.keys(dictionaries.en).sort(),
    Object.keys(dictionaries.ru).sort(),
    'словари en и ru должны содержать одинаковые ключи',
  )
  for (const key of ['sectionProject', 'sectionChanges', 'statusIdle', 'statusClean', 'statusChanges', 'statusError', 'emptyHint', 'filesCount', 'branchLinePrefix', 'projectDirLabel']) {
    assert.ok(key in dictionaries.en, `en: нет ключа ${key}`)
    assert.ok(key in dictionaries.ru, `ru: нет ключа ${key}`)
  }
})

test('git init: кнопка только при ошибке про git, а не при любой ошибке', () => {
  const notGit = 'проект не является git-репозиторием'
  const offered = renderDetail(statesWith({ 3: notGit, 6: '' }))
  assert.ok(
    offered.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:initGit'),
    'при ошибке «не git» есть кнопка создания репозитория',
  )
  assert.ok(offered.texts.includes('t:noGit'), 'подсказка про отсутствие git')

  const confirmed = renderDetail(statesWith({ 3: notGit, 6: '__init__' }))
  assert.ok(confirmed.texts.includes('t:initConfirm'), 'подтверждение первого коммита')
  assert.ok(
    confirmed.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:yes'),
    'есть кнопка «Да, откатить/создать»',
  )

  // Сетевая ошибка: предлагать git init нельзя — это создало бы репозиторий
  // и первый коммит в неподходящем месте.
  const networkError = renderDetail(statesWith({ 3: 'сеть недоступна', 6: '__init__' }))
  assert.equal(
    networkError.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:initGit'),
    false,
    'при сетевой ошибке нет кнопки git init',
  )
  assert.equal(
    networkError.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:yes'),
    false,
    'при сетевой ошибке нет подтверждения git init',
  )
  assert.equal(networkError.texts.includes('t:noGit'), false, 'нет ложной подсказки «проект пока не под git»')
  const alert = networkError.nodes.find((node) => node.props?.role === 'alert')
  assert.ok(alert, 'ошибка объявлена role=alert')

  // Отклонённый первый коммит (например, из-за .env) — кнопку повтора оставляем.
  const blocked = renderDetail(statesWith({ 3: 'отказ: первый коммит не создан — в файлах есть похожие на секреты: .env', 6: '' }))
  assert.ok(
    blocked.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:initGit'),
    'после отклонённого первого коммита можно повторить после .gitignore',
  )
  assert.equal(blocked.texts.includes('t:noGit'), false, 'для отклонённого коммита нет подсказки «не под git»')
})

test('доступность: файлы открываются с клавиатуры, focus-visible у файлов и «Дополнительно»', () => {
  const { nodes } = renderDetail(loadedStates())
  const rows = nodes.filter((node) => node.props?.className === 'dshrv-page-file')
  assert.equal(rows.length, 2)
  for (const row of rows) {
    assert.equal(row.props.role, 'button', 'строка файла — кнопка для скринридера')
    assert.equal(row.props.tabIndex, 0, 'строка файла в порядке Tab')
    assert.equal(row.props['aria-expanded'], 'false', 'состояние diff объявлено')
    assert.equal(typeof row.props.onKeyDown, 'function')
    let prevented = false
    row.props.onKeyDown({ key: 'Enter', preventDefault: () => { prevented = true } })
    assert.equal(prevented, true, 'Enter не прокручивает страницу, а открывает diff')
    row.props.onKeyDown({ key: ' ', preventDefault: () => {} })
    row.props.onKeyDown({ key: 'a', preventDefault: () => { throw new Error('лишняя клавиша не должна перехватываться') } })
  }
  const active = renderDetail(loadedStates({ 4: 'src/a.js' }))
  const activeRow = active.nodes.find((node) => node.props?.className === 'dshrv-page-file')
  assert.equal(activeRow.props['aria-expanded'], 'true', 'открытый файл помечен aria-expanded=true')

  const css = pageCss(nodes)
  assert.match(css, /\.dshrv-page-file:focus-visible/, 'focus-visible для строк файлов')
  assert.match(css, /\.dshrv-page-acc-toggle:focus-visible/, 'focus-visible для кнопки «Дополнительно»')
})

test('PR: подтверждение заблокировано без GitHub и на базовой ветке, поля подписаны', () => {
  const basePr = { title: 'Заголовок', body: '', base: 'main', head: 'feature', github: { owner: 'acme', repo: 'app' } }
  const allowed = renderDetail(statesWith({ 17: basePr }))
  const allowedButton = allowed.nodes.find((node) => node.type === 'button' && textsOf(node).join('') === 't:confirm')
  assert.ok(allowedButton)
  assert.equal(allowedButton.props.disabled, false)
  assert.equal(allowedButton.props['aria-disabled'], 'false')
  assert.equal(allowedButton.props.title, 't:createPrHint')

  const noGithub = renderDetail(statesWith({ 17: { ...basePr, github: null } }))
  const noGithubButton = noGithub.nodes.find((node) => node.type === 'button' && textsOf(node).join('') === 't:confirm')
  assert.equal(noGithubButton.props.disabled, true, 'без GitHub подтверждать нечего')
  assert.equal(noGithubButton.props['aria-disabled'], 'true')
  assert.equal(noGithubButton.props.title, 't:prNoGithub')

  const sameBranch = renderDetail(statesWith({ 17: { ...basePr, head: 'main' } }))
  const sameButton = sameBranch.nodes.find((node) => node.type === 'button' && textsOf(node).join('') === 't:confirm')
  assert.equal(sameButton.props.disabled, true, 'head === base заблокирован')
  assert.equal(sameButton.props.title, 't:prMainWarning')

  const labels = new Set(allowed.nodes.filter((node) => node.type === 'input' || node.type === 'textarea').map((node) => node.props?.['aria-label']))
  for (const key of ['t:prTitle', 't:prBody', 't:prBase', 't:prHead']) {
    assert.ok(labels.has(key), `поле PR подписано: ${key}`)
  }
  const withPending = renderDetail(loadedStates({ 10: { dir: '.', repo: '.', repoPath: '.', branch: 'main', files: ['a.js'], total: 1, warnings: [], message: '' } }))
  const messageInput = withPending.nodes.find((node) => node.type === 'input' && node.props?.placeholder === 't:commitMessage')
  assert.equal(messageInput.props['aria-label'], 't:commitMessage', 'поле сообщения коммита подписано')
})

test('push не прошёл после коммита: есть кнопка «Повторить отправку»', () => {
  const failed = renderDetail(statesWith({
    2: false,
    9: {
      ok: false,
      title: 't:commitCreated ✓ / t:pushFailed',
      details: ['t:repoLabel: . (main)', 't:commitCreated: abc123; t:filesCount: 1', 't:remoteLabel: origin; t:branchLabel: main; t:codeLabel: 1'],
      output: 'fatal: unable to access',
      truncated: false,
      retryPush: '.publish/dsh-review',
    },
  }))
  const retry = failed.nodes.find((node) => node.type === 'button' && textsOf(node).join('') === 't:retryPush')
  assert.ok(retry, 'нет кнопки повтора push')
  assert.equal(retry.props.title, 't:retryPushHint')
  assert.equal(retry.props['aria-label'], 't:retryPushHint')
  assert.equal(typeof retry.props.onClick, 'function')
  assert.equal(retry.props.style.height, 36)
  assert.equal(retry.props.style.borderRadius, 10)
  assert.equal(retry.props.disabled, false)
  assert.ok(failed.texts.includes('t:commitCreated ✓ / t:pushFailed'), 'видно, что коммит создан, а push нет')

  const normal = renderDetail(loadedStates({
    9: { ok: true, title: 't:pushed', details: [], output: '', truncated: false },
  }))
  assert.equal(
    normal.nodes.some((node) => node.type === 'button' && textsOf(node).join('') === 't:retryPush'),
    false,
    'без ошибки push кнопки повтора нет',
  )
})

test('ветка без upstream: человеческая подпись вместо прочерков', () => {
  const { nodes } = renderDetail(loadedStates({ 15: { ok: true, branch: 'feature', ahead: null, behind: null } }))
  const chip = chipByText(nodes, 't:branchLinePrefix: feature · t:branchNoUpstream')
  assert.ok(chip, 'чип ветки без upstream показывает понятную подпись')
  const noValues = renderDetail(loadedStates({ 15: { ok: true, branch: 'main', ahead: 1, behind: 0 } }))
  assert.ok(chipByText(noValues.nodes, 't:branchLinePrefix: main · 1↑/0↓'), 'числа ahead/behind остались прежними')
})


test('английские подписи результата не содержат русских значений', () => {
  const { locales } = renderDetail()
  const en = locales[0].dictionaries.en
  assert.equal(en.remoteLabel, 'remote')
  assert.equal(en.hashLabel, 'revision')
  for (const value of [en.remoteLabel, en.hashLabel]) {
    assert.doesNotMatch(value, /[\u0400-\u04FF]/, `в en остался русский текст: ${value}`)
  }
})

test('доступность: notice и результат действия объявляются скринридеру', () => {
  const notice = renderDetail(statesWith({ 7: 't:messageRequired' })).nodes.find(
    (node) => node.type === 'span' && textsOf(node).join('') === 't:messageRequired',
  )
  assert.ok(notice, 'notice отрисован')
  assert.equal(notice.props.role, 'status', 'notice объявлен status')
  assert.equal(notice.props['aria-live'], 'polite', 'notice объявляется вежливо')

  const resultPanel = (actionResult) => renderDetail(loadedStates({ 9: actionResult })).nodes.find(
    (node) => node.type === 'section' && textsOf(node).includes(actionResult.title),
  )
  const okPanel = resultPanel({ ok: true, title: 't:pushed', details: [], output: '', truncated: false })
  assert.ok(okPanel, 'успешный результат отрисован')
  assert.equal(okPanel.props.role, 'status', 'успешный результат — status')

  const failPanel = resultPanel({ ok: false, title: 't:pushFailed', details: [], output: '', truncated: false })
  assert.ok(failPanel, 'ошибочный результат отрисован')
  assert.equal(failPanel.props.role, 'alert', 'ошибка результата — alert')
})

test('detached HEAD: ветка без имени показывает существующую подпись', () => {
  for (const branch of [null, '']) {
    const { nodes } = renderDetail(loadedStates({ 15: { ok: true, branch, ahead: null, behind: null } }))
    const chip = chipByText(nodes, 't:branchLinePrefix: t:branchDetached · t:branchNoUpstream')
    assert.ok(chip, `ветка ${JSON.stringify(branch)} показывает branchDetached`)
  }
})

test('diff: легенда объясняет красные строки, выбранный файл не меняет вёрстку', () => {
  const { texts, locales } = renderDetail(loadedStates({
    4: 'src/a.js',
    5: [
      { number: 1, kind: 'del', line: '-old' },
      { number: 2, kind: 'add', line: '+new' },
    ],
  }))
  assert.ok(texts.includes('t:diffLegend'), 'под diff есть пояснение цветов')
  assert.match(locales[0].dictionaries.ru.diffLegend, /не ошибки/i)
  assert.match(locales[0].dictionaries.en.diffLegend, /not an error/i)
})

test('выбранный каталог передаётся в state, diff, revert и init; автообновление только читает', () => {
  assert.match(SOURCE, /post\(STATE_PATH, dir === '' \? \{\} : \{ dir \}\)/, 'state получает выбранный dir')
  assert.match(SOURCE, /post\(DIFF_PATH, \{ path: file\.path, dir: selectedDir \}\)/, 'diff получает выбранный dir')
  assert.match(SOURCE, /post\(REVERT_PATH, \{[^}]*dir: selectedDir/s, 'revert получает выбранный dir')
  assert.match(SOURCE, /post\(INIT_PATH, \{ confirm: true, dir: selectedDir \}\)/, 'init получает выбранный dir')
  assert.match(SOURCE, /setInterval\(refresh, 5000\)/, 'есть периодическое автообновление')
  assert.match(SOURCE, /load\(\{ silent: true, dir: selectedDir \}\)/, 'автообновление тихое и не сбрасывает каталог')
  assert.match(SOURCE, /loadBranchInfo\(\{ silent: true \}\)/, 'ветка обновляется без красной ошибки при сбое')
})
