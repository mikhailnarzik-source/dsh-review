/**
 * Общие правила безопасности для git-операций плагина: какие пути похожи на
 * секреты, какие опасны для коммита и как скрыть учётные данные из URL remote.
 *
 * Вынесено отдельно, чтобы `initRepository` (первый коммит) применял ровно те
 * же запреты, что и обычный `commitChanges`, и `git init` не был обходом.
 */

/** Сколько изменённых файлов можно закоммитить за один раз. */
export const MAX_COMMIT_FILES = 500

const SECRET_BASENAME = [
  /^\.env(\..+)?$/i,
  /\.key$/i,
  /secret/i,
  /^credentials/i,
  /\.pem$/i,
]
const DANGEROUS_DIRS = new Set(['node_modules', '.npm-cache', '.pnpm-store', '.artifacts'])
const DANGEROUS_FILE = /\.log$/i

/**
 * Похож ли путь на файл с секретом.
 * @param {unknown} filePath путь из git
 * @returns {boolean}
 */
export function lookLikeSecret(filePath) {
  const normalized = String(filePath ?? '').replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? ''
  if (base === '') return false
  return SECRET_BASENAME.some(pattern => pattern.test(base))
}

/** Найти в списке путей файлы, похожие на секреты. */
export function findSecretPaths(paths) {
  return (Array.isArray(paths) ? paths : []).filter(path => lookLikeSecret(path))
}

/**
 * Почему путь опасно коммитить: служебный каталог или лог.
 * @param {unknown} filePath путь из git
 * @returns {string | null} причина или null
 */
export function dangerousPathKind(filePath) {
  const normalized = String(filePath ?? '').replace(/\\/g, '/')
  const segments = normalized.split('/').filter(segment => segment !== '')
  const base = segments.pop() ?? ''
  for (const segment of segments) {
    if (DANGEROUS_DIRS.has(segment)) return `${segment}/`
  }
  if (DANGEROUS_DIRS.has(base)) return `${base}/`
  if (DANGEROUS_FILE.test(base)) return '*.log'
  return null
}

/** Найти в списке путей опасные. */
export function findDangerousPaths(paths) {
  return (Array.isArray(paths) ? paths : []).filter(path => dangerousPathKind(path) !== null)
}

/** Первые несколько путей для сообщения. */
export function previewPaths(paths, limit = 5) {
  const list = (Array.isArray(paths) ? paths : []).slice(0, limit)
  const rest = (Array.isArray(paths) ? paths.length : 0) - list.length
  return list.join(', ') + (rest > 0 ? ` и ещё ${rest}` : '')
}

/**
 * Скрыть логины/пароли/токены из URL в тексте: `https://user:token@host/...`
 * превращается в `https://***@host/...`, `user:pass@host:path` — в `***@host:path`.
 * Обычный `git@github.com:owner/repo` не содержит пароля и не меняется.
 * @param {unknown} value текст или URL remote
 * @returns {string}
 */
export function redactCredentials(value) {
  return String(value ?? '')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi, '$1***@')
    .replace(/(^|[\s'"(])([^\s@/:'"]+:[^\s@/'"]+)@(?=[A-Za-z0-9.-]+[:/])/g, '$1***@')
}
