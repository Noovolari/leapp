// Publishes @noovolari/leapp-core on npm as upstream did, from CI
// (core.yml, job publish-npm) with NPM_TOKEN. The guard refuses a version not greater than the published one.
module.exports = {
  cli: {
    name: 'release',
    description: 'Publish the leapp-core library on npm',
    version: '0.2',
  },
  deps: [],
  run: async () => {
    const path = await gushio.import('path')
    const shellJs = await gushio.import('shelljs')
    const {checkPublishable} = require('../../../gushio/npm-version-guard')

    shellJs.cd(path.join(__dirname, '..'))
    const version = require('../package.json').version
    const view = shellJs.exec('npm view @noovolari/leapp-core version', {silent: true})
    if (view.code !== 0) {
      throw new Error(`npm view @noovolari/leapp-core failed: ${view.stderr}`)
    }
    const published = view.stdout.trim()
    const check = checkPublishable(version, published)
    if (!check.publishable) {
      throw new Error(check.message)
    }

    console.log(`Publishing @noovolari/leapp-core ${version} with dist-tag ${check.distTag} (published: ${published})...`)
    const result = shellJs.exec(`npm publish --tag ${check.distTag}`)
    if (result.code !== 0) {
      throw new Error(result.stderr)
    }
    console.log(`@noovolari/leapp-core ${version} published on npm`)
  },
}
