/* eslint-env browser */
// Language switch: keeps the section you are on and remembers the choice.
// Polish is the default; a visitor who picked English once gets it again.
(function () {
  const KEY = 'minebot-lang'
  const page = document.documentElement.lang
  let saved = null
  try { saved = localStorage.getItem(KEY) } catch (e) {}

  const other = document.querySelector('.lang a[data-lang]')
  if (saved && saved !== page && other && other.dataset.lang === saved && !sessionStorage.getItem(KEY + '-moved')) {
    sessionStorage.setItem(KEY + '-moved', '1')
    location.replace(other.href.split('#')[0] + location.hash)
    return
  }

  if (other) {
    other.addEventListener('click', function (event) {
      event.preventDefault()
      try { localStorage.setItem(KEY, other.dataset.lang) } catch (e) {}
      location.href = other.href.split('#')[0] + location.hash
    })
  }
})()

// Magnifier for screenshots (a.zoom around an img): with a mouse, a lens under the cursor shows
// that part of the image larger than the real window; a click or tap still opens the full image.
;(function () {
  const ZOOM = 1.3 // lens scale against the screenshot's real size (the image is captured at 2x)
  const lens = document.createElement('div')
  lens.className = 'lens'
  lens.setAttribute('aria-hidden', 'true')
  document.body.appendChild(lens)

  document.querySelectorAll('a.zoom img').forEach(function (img) {
    function hide () { lens.style.display = 'none' }
    img.addEventListener('pointermove', function (event) {
      if (event.pointerType !== 'mouse' || !img.naturalWidth) return hide()
      const box = img.getBoundingClientRect()
      const fullW = img.naturalWidth / 2 * ZOOM
      const fullH = img.naturalHeight / 2 * ZOOM
      const x = (event.clientX - box.left) / box.width
      const y = (event.clientY - box.top) / box.height
      const w = lens.offsetWidth || 520
      const h = lens.offsetHeight || 320
      lens.style.display = 'block'
      lens.style.backgroundImage = 'url("' + img.currentSrc + '")'
      lens.style.backgroundSize = fullW + 'px ' + fullH + 'px'
      lens.style.backgroundPosition = (w / 2 - x * fullW) + 'px ' + (h / 2 - y * fullH) + 'px'
      lens.style.left = (event.clientX - w / 2) + 'px'
      lens.style.top = (event.clientY - h / 2) + 'px'
    })
    img.addEventListener('pointerleave', hide)
    // Open the variant on screen (light or dark), not always the light one.
    img.closest('a').addEventListener('click', function () { if (img.currentSrc) this.href = img.currentSrc })
    window.addEventListener('scroll', hide, { passive: true })
  })
})()
