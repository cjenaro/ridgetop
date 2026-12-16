import { createGameHost, isMain, startGameHost } from 'ridgetop/server'

const files = ['index.html', 'game-ui.css']

export function createControlFieldServer({ testing }: { testing?: boolean } = {}) {
  const source = import.meta.url.endsWith('.ts')
  const root = new URL(source ? '.' : '../', import.meta.url)
  const moduleRoot = new URL(source ? 'dist/' : '.', import.meta.url)
  return createGameHost({
    root,
    moduleRoot,
    files,
    mounts: {
      '/control-field/': { dir: new URL('control-field/', moduleRoot), extensions: ['js'] }
    },
    aliases: { '/': 'index.html' },
    testing
  })
}

if (isMain(import.meta.url)) {
  const testing = process.argv.includes('--testing')
  const app = createControlFieldServer({ testing })
  startGameHost(app, testing ? { host: '127.0.0.1', name: 'Control Field testing' } : { name: 'Control Field' })
}
