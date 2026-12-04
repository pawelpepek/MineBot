const fs = require('fs')
const path = require('path')

const DATA_DIR = path.join(__dirname, '..', '..', 'data', 'lang')
const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const RESOURCES_URL = 'https://resources.download.minecraft.net'

// The game's own Polish names ("Dębowe deski", "Złoże złota") are in its language file, which
// the launcher downloads as an asset: version manifest → version → asset index → pl_pl.json.
// It is Mojang's text, so it isn't in the repository: fetched once into data/lang/ (git-ignored).
// Resolves to the parsed file, or null when it can't be had (offline) — the bot then knows only
// the resources in src/world/resources.js.
async function loadLang (version, { dir = DATA_DIR, fetch = globalThis.fetch, language = 'pl_pl' } = {}) {
  const file = path.join(dir, version, `${language}.json`)
  try {
    if (!fs.existsSync(file)) {
      const text = await download(version, language, fetch)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    console.log(`No Polish item names (${err.message}) - only the built-in resources are understood`)
    return null
  }
}

async function download (version, language, fetch) {
  const json = async url => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    return response.json()
  }
  const manifest = await json(MANIFEST_URL)
  const entry = manifest.versions.find(v => v.id === version)
  if (!entry) throw new Error(`Minecraft ${version} is not in the version manifest`)
  const { assetIndex } = await json(entry.url)
  const { objects } = await json(assetIndex.url)
  const asset = objects[`minecraft/lang/${language}.json`]
  if (!asset) throw new Error(`no ${language} language file for ${version}`)
  const response = await fetch(`${RESOURCES_URL}/${asset.hash.slice(0, 2)}/${asset.hash}`)
  if (!response.ok) throw new Error(`language file: HTTP ${response.status}`)
  return response.text()
}

module.exports = { loadLang }
