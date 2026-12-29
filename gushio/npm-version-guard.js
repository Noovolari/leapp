// What `npm publish` of @noovolari/leapp-core may publish. Pure functions, no Gushio globals and no
// dependencies (the CI publish job runs it before any root install).

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

const parse = (version) => {
  const match = SEMVER.exec(version)
  if (!match) {
    throw new Error(`${version} is not a valid SemVer version`)
  }
  return {core: match.slice(1, 4).map(Number), prerelease: match[4] ? match[4].split('.') : []}
}

const compareIdentifiers = (a, b) => {
  const numericA = /^\d+$/.test(a)
  const numericB = /^\d+$/.test(b)
  if (numericA && numericB) return Math.sign(Number(a) - Number(b))
  if (numericA !== numericB) return numericA ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

// SemVer 2.0.0 precedence: -1, 0 or 1.
const compare = (left, right) => {
  const a = parse(left)
  const b = parse(right)
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return Math.sign(a.core[i] - b.core[i])
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return Math.sign(b.prerelease.length - a.prerelease.length)
  }
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i++) {
    const result = compareIdentifiers(a.prerelease[i], b.prerelease[i])
    if (result !== 0) return result
  }
  return Math.sign(a.prerelease.length - b.prerelease.length)
}

/** Whether `version` may be published over `published`, and with which dist-tag (`next` for a prerelease). */
const checkPublishable = (version, published) => {
  if (compare(version, published) <= 0) {
    return {publishable: false, message: `version ${version} is not greater than the published ${published}`}
  }
  return {publishable: true, distTag: parse(version).prerelease.length > 0 ? 'next' : 'latest'}
}

module.exports = {checkPublishable, compare}
