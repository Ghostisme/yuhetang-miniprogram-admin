import {defineConfig, loadEnv} from 'vite'
import {randomBytes} from 'node:crypto'
import react from '@vitejs/plugin-react'
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.API_PROXY_TARGET || 'http://127.0.0.1:8790'
  const proxy = {'/api': target, '/uploads': target}
  // One identity per build, shared by the entry HTML, JS and public manifest.
  const release = {schema:1,version:`${Date.now()}-${randomBytes(6).toString('hex')}`,builtAt:new Date().toISOString()}
  return {
    define: {__YHT_ADMIN_RELEASE__:JSON.stringify(release)},
    plugins: [react(),{
      name:'yht-admin-release',apply:'build',
      transformIndexHtml(){return [{tag:'meta',attrs:{name:'yht-admin-build',content:release.version},injectTo:'head'}]},
      generateBundle(){this.emitFile({type:'asset',fileName:'admin-version.json',source:JSON.stringify(release)+'\n'})},
    }],
    server: {host: '0.0.0.0', port: 5181, strictPort: true, proxy},
    preview: {host: '0.0.0.0', port: 5181, strictPort: true, proxy},
  }
})
