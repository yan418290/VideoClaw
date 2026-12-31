import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 桌面版打包需要 standalone 输出（自带 server.js 可由 Electron 运行）
  output: "standalone",
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // Next rewrite 反向代理默认 30s 超时，而图文大纲一次要 30~40s、单张出图 60~90s，
  // 经 /api/image-text 转发会在 30s 被切断（socket hang up）。RedInk 走 Vite proxy
  // 默认无此限制，这里放宽到 15 分钟覆盖整条出图流程。
  experimental: {
    proxyTimeout: 15 * 60 * 1000,
  },
  async rewrites() {
    return [
      {
        source: '/code/:path*',
        destination: 'http://127.0.0.1:8000/code/:path*',
      },
      {
        source: '/api/sessions',
        destination: 'http://127.0.0.1:8000/api/sessions',
      },
      {
        source: '/api/sessions/:path*',
        destination: 'http://127.0.0.1:8000/api/sessions/:path*',
      },
      // 工作流 API
      {
        source: '/api/project/:path*',
        destination: 'http://127.0.0.1:8000/api/project/:path*',
      },
      {
        source: '/api/stages',
        destination: 'http://127.0.0.1:8000/api/stages',
      },
      {
        source: '/api/upload_media',
        destination: 'http://127.0.0.1:8000/api/upload_media',
      },
      {
        source: '/api/upload_file',
        destination: 'http://127.0.0.1:8000/api/upload_file',
      },
      {
        source: '/api/temp_media',
        destination: 'http://127.0.0.1:8000/api/temp_media',
      },
      {
        source: '/api/temp_media/:path*',
        destination: 'http://127.0.0.1:8000/api/temp_media/:path*',
      },
      {
        source: '/api/models',
        destination: 'http://127.0.0.1:8000/api/models',
      },
      {
        source: '/api/config',
        destination: 'http://127.0.0.1:8000/api/config',
      },
      {
        source: '/api/config/:path*',
        destination: 'http://127.0.0.1:8000/api/config/:path*',
      },
      {
        source: '/api/cache/:path*',
        destination: 'http://127.0.0.1:8000/api/cache/:path*',
      },
      // 一键 pipeline API
      {
        source: '/api/pipelines',
        destination: 'http://127.0.0.1:8000/api/pipelines',
      },
      {
        source: '/api/pipelines/:path*',
        destination: 'http://127.0.0.1:8000/api/pipelines/:path*',
      },
      {
        source: '/api/tasks',
        destination: 'http://127.0.0.1:8000/api/tasks',
      },
      {
        source: '/api/tasks/:path*',
        destination: 'http://127.0.0.1:8000/api/tasks/:path*',
      },
      // 全局任务队列快照
      {
        source: '/api/queue',
        destination: 'http://127.0.0.1:8000/api/queue',
      },
      {
        source: '/api/queue/:path*',
        destination: 'http://127.0.0.1:8000/api/queue/:path*',
      },
      // 临时工作台 API
      {
        source: '/api/sandbox/:path*',
        destination: 'http://127.0.0.1:8000/api/sandbox/:path*',
      },
      // 我的资产 API
      {
        source: '/api/assets',
        destination: 'http://127.0.0.1:8000/api/assets',
      },
      {
        source: '/api/assets/:path*',
        destination: 'http://127.0.0.1:8000/api/assets/:path*',
      },
      // 语音厂商能力
      {
        source: '/api/tts/:path*',
        destination: 'http://127.0.0.1:8000/api/tts/:path*',
      },
      // 图文创作 API
      {
        source: '/api/image-text/:path*',
        destination: 'http://127.0.0.1:8000/api/image-text/:path*',
      },
      // 豆包免费版（逆向 API + 去水印）API：漏配会让配置页所有请求 404，
      // 表现为状态一直「未运行」、点「启动服务」毫无反应。
      {
        source: '/api/doubao-free',
        destination: 'http://127.0.0.1:8000/api/doubao-free',
      },
      {
        source: '/api/doubao-free/:path*',
        destination: 'http://127.0.0.1:8000/api/doubao-free/:path*',
      },
      // 授权锁屏/激活 API 与独立激活页（漏配会让锁屏永远拿不到状态、激活入口 404）
      {
        source: '/api/license',
        destination: 'http://127.0.0.1:8000/api/license',
      },
      {
        source: '/api/license/:path*',
        destination: 'http://127.0.0.1:8000/api/license/:path*',
      },
      {
        source: '/license',
        destination: 'http://127.0.0.1:8000/license',
      },
    ];
  },
};

export default nextConfig;
