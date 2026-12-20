# 本地一键运行镜像（docker compose up --build）
# 运行时 = adep serve：函数 /api/{fn} + /healthz + 静态托管 + SQLite（Bun 原生，缺省降级 sim）
FROM oven/bun:1

WORKDIR /app

# 安装依赖（含 @adep/cli —— serve 的同源运行时）
COPY package.json ./
RUN bun install

# 应用代码（.dockerignore 已排除 node_modules / .env / 构建产物）
COPY . .

# 前端为原生静态资源（web/），无需构建；此处仅在声明了 build 脚本时执行
RUN if bun -e "process.exit(JSON.parse(require('fs').readFileSync('package.json','utf8')).scripts?.build ? 0 : 1)"; then bun run build; else echo "[docker] 本模板无 build 脚本，跳过前端构建"; fi

EXPOSE 8787

# 容器内必须绑非回环才可达（serve 的 HOST 环境变量语义）
ENV HOST=0.0.0.0 PORT=8787

# 健康检查：oven/bun 基础镜像不带任何 HTTP 客户端工具，bun 自带 fetch 零外部依赖
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD bun -e "await fetch('http://localhost:' + (process.env.PORT ?? '8787') + '/healthz').then(r => { if (!r.ok) process.exit(1) })" || exit 1

# 启动 = package.json 的 scripts.start：静态目录 / --schema / --spa 都在那里定档
CMD ["bun", "run", "start"]
