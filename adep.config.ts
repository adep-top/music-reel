// adep 项目配置：CLI（dev / serve / deploy）按 default export 读取。
// - name：项目标识（deploy / db 等命令的缺省 project slug）
// - template：脚手架模板
// - functionsDir：云函数目录（缺省 functions/）
// - functions_prefix：云函数路由前缀，默认 /api（线上 /api/{fn} 对齐）
export default {
  name: 'music-reel',
  functionsDir: 'functions',
  functions_prefix: '/api',
  template: 'fullstack',
}
