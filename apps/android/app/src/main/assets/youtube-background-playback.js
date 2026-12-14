// Only the embedded YouTube document receives these visibility overrides.
(() => {
  if (window.parent === window || !location.pathname.startsWith('/embed/')) return

  Object.defineProperties(document, {
    visibilityState: { configurable: true, get: () => 'visible' },
    hidden: { configurable: true, get: () => false },
  })
  window.addEventListener('visibilitychange', event => {
    if (event.target === document) event.stopImmediatePropagation()
  }, true)
})()
