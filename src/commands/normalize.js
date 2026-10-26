// Lowercase, no diacritics, words separated by single spaces: "Zbierz 16 żelaza!" → "zbierz 16 zelaza".
function normalize (text) {
  return text
    .replace(/(\d)[,.](\d)/g, '$1$2') // Whisper wrote "64" as "6,4"; nobody gives the bot decimals
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

module.exports = { normalize }
