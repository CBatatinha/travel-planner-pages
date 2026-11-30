;(() => {
  const controller = navigator.serviceWorker.controller
  const gate = () => {
    const home = new URL('../', location.href)
    home.hash = location.hash
    location.replace(home)
  }
  if (!controller) {
    gate()
    return
  }

  const channel = new MessageChannel()
  const key = new Promise(resolve => {
    channel.port1.onmessage = ({ data }) => {
      channel.port1.close()
      if (!data.key) gate()
      resolve(data.key)
    }
  })

  navigator.serviceWorker.addEventListener('message', async event => {
    if (event.source === navigator.serviceWorker.controller && event.data?.type === 'recover-key' && event.ports[0]) {
      event.ports[0].postMessage({ key: await key })
    }
  })
  controller.postMessage({ type: 'read-key' }, [channel.port2])

  // The navigation ticket is single-use and can be removed from the address bar.
  history.replaceState(null, '', location.pathname + location.hash)
  navigator.serviceWorker.addEventListener('controllerchange', gate)
  window.addEventListener('lock-trip-planner', () => {
    controller.postMessage({ type: 'lock' })
    gate()
  }, { once: true })
})()
