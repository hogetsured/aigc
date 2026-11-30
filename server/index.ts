import { createApp } from './app.ts'
import { loadConfig } from './config.ts'

const config = loadConfig()
const host = config.host ?? (config.production ? '0.0.0.0' : '127.0.0.1')
const server = createApp(config).listen(config.port, host, () => {
  const displayHost = host === '0.0.0.0' ? 'localhost' : host
  console.log(`立几智境 API: http://${displayHost}:${config.port} (bind ${host}) · ${config.production ? 'production' : 'development'}`)
})
server.on('connection', socket => { socket.setKeepAlive(true, 15_000) })
server.on('error', () => { console.error('API 启动失败：请检查 PORT 是否被占用。'); process.exitCode = 1 })
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => server.close(() => process.exit(0)))
