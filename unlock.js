const form = document.querySelector('#unlock')
const input = document.querySelector('#password')
const button = form.querySelector('button')
const status = document.querySelector('#unlock-status')
const workerPath = new URL('./gate-worker.js', location.href).href

async function getController() {
  if (!navigator.serviceWorker) throw new Error('Use an up-to-date browser with service workers enabled.')
  await navigator.serviceWorker.register(workerPath, { updateViaCache: 'none' })
  await navigator.serviceWorker.ready
  if (navigator.serviceWorker.controller?.scriptURL === workerPath) return navigator.serviceWorker.controller

  return new Promise((resolve, reject) => {
    const controllerChanged = () => {
      const controller = navigator.serviceWorker.controller
      if (controller?.scriptURL === workerPath) {
        clearTimeout(timeout)
        navigator.serviceWorker.removeEventListener('controllerchange', controllerChanged)
        resolve(controller)
      }
    }
    const timeout = setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', controllerChanged)
      reject(new Error('Refresh this page to finish starting the planner.'))
    }, 8000)
    navigator.serviceWorker.addEventListener('controllerchange', controllerChanged)
    controllerChanged()
  })
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  status.textContent = 'Unlocking…'
  try {
    const controller = await getController()
    const result = await new Promise((resolve, reject) => {
      const channel = new MessageChannel()
      const timeout = setTimeout(() => {
        channel.port1.close()
        reject(new Error('The planner took too long to load. Try again with a connection.'))
      }, 40000)
      channel.port1.onmessage = ({ data }) => {
        clearTimeout(timeout)
        channel.port1.close()
        resolve(data)
      }
      controller.postMessage({ type: 'unlock', password: input.value }, [channel.port2])
    })
    if (!result.ticket) throw new Error(result.message)
    form.reset()
    const app = new URL('./app/', location.href)
    app.searchParams.set('ticket', result.ticket)
    app.hash = location.hash
    location.replace(app)
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Could not unlock the planner.'
    input.select()
    input.focus()
    button.disabled = false
  }
})
