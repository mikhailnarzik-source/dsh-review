import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const NS = 'dshReview'

function loadModule() {
  let registration
  vm.runInNewContext(SOURCE, {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    console: { error() {}, warn() {}, log() {} },
  }, { filename: 'client.js' })
  assert.ok(registration)
  return registration.factory((name) => {
    if (name !== 'react') throw new Error(`unexpected require: ${name}`)
    return new Proxy({}, { get: () => function hook() {} })
  })
}

function makeLocale() {
  const dictionaries = new Map()
  return {
    register(namespace, dicts) {
      for (const locale of Object.keys(dicts)) {
        if (dictionaries.has(`${namespace}:${locale}`)) {
          throw new Error(`locale namespace "${namespace}" already has locale "${locale}"`)
        }
      }
      for (const [locale, dict] of Object.entries(dicts)) dictionaries.set(`${namespace}:${locale}`, dict)
      return () => {
        for (const [locale, dict] of Object.entries(dicts)) {
          if (dictionaries.get(`${namespace}:${locale}`) === dict) dictionaries.delete(`${namespace}:${locale}`)
        }
      }
    },
    bind() { return (key) => key },
    size() { return dictionaries.size },
  }
}

function makeContext(locale, disposers) {
  return {
    locale,
    slots: {
      inject(_name, callback) { callback() },
      register() { return () => {} },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
}

test('HMR: словарь снимается при выгрузке и регистрируется заново', () => {
  const module = loadModule()
  const locale = makeLocale()
  let disposers = []
  module.apply(makeContext(locale, disposers))
  assert.equal(locale.size(), 2)
  for (const dispose of disposers.reverse()) dispose()
  assert.equal(locale.size(), 0)
  disposers = []
  module.apply(makeContext(locale, disposers))
  assert.equal(locale.size(), 2)
})

test('HMR: словарь прежней версии без disposer не валит активацию', () => {
  const module = loadModule()
  const locale = makeLocale()
  locale.register(NS, { en: {}, ru: {} })
  const disposers = []
  assert.doesNotThrow(() => module.apply(makeContext(locale, disposers)))
  assert.equal(locale.size(), 2)
})
