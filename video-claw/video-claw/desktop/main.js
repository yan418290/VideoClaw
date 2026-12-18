const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const BACKEND_PORT = 8000;
const FRONTEND_PORT = 3000;
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`;

let mainWindow = null;
let backendProc = null;
let frontendProc = null;
let quitting = false;

const isPackaged = app.isPackaged;
// 打包后 extraResources 布局：
//   resources/backend/VideoClawBackend(.exe)  PyInstaller onedir
//   resources/frontend/server.js              Next standalone
const resourcesDir = isPackaged
  ? process.resourcesPath
  : path.join(__dirname, 'resources');
const backendExe = path.join(
  resourcesDir, 'backend',
  process.platform === 'win32' ? 'VideoClawBackend.exe' : 'VideoClawBackend'
);
const frontendServer = path.join(resourcesDir, 'frontend', 'server.js');

function log(...args) {
  console.log(`[VideoClaw] ${args.join(' ')}`);
}

/**
 * 用户数据目录：所有可写数据（config.yaml / code / temp）都在这里，
 * 升级安装只替换程序目录，数据始终保留。
 */
function setupDataDir() {
  const dataDir = app.getPath('userData');
  fs.mkdirSync(path.join(dataDir, 'code'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'temp'), { recursive: true });
  const env = {
    VIDEOCLAW_DATA_DIR: dataDir,
    // 打包环境的数据目录 ≠ 程序目录：旧版本（把数据写进程序目录的安装包）
    // 升级上来时，后端首启会把旧数据搬到数据目录。全新安装时为空操作。
    VIDEOCLAW_MIGRATE_LEGACY: '1',
  };
  log(`data dir = ${dataDir}`);
  return env;
}

function waitUntilHealthy(url, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) return resolve();
        retry();
      });
      req.on('error', retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - started > timeoutMs) {
        return reject(new Error(`服务未在 ${timeoutMs / 1000}s 内就绪: ${url}`));
      }
      setTimeout(attempt, 500);
    };
    attempt();
  });
}

function startBackend(extraEnv) {
  if (!fs.existsSync(backendExe)) {
    throw new Error(`未找到后端程序: ${backendExe}`);
  }
  backendProc = spawn(backendExe, [], {
    cwd: extraEnv.VIDEOCLAW_DATA_DIR, // 后端按 CWD 相对路径读写 code/...
    env: { ...process.env, ...extraEnv, PYTHONUNBUFFERED: '1' },
    windowsHide: true,
  });
  backendProc.stdout.on('data', (d) => log('backend:', String(d).trim()));
  backendProc.stderr.on('data', (d) => log('backend!:', String(d).trim()));
  backendProc.on('exit', (code) => {
    log(`backend exited (${code})`);
    backendProc = null;
    if (!quitting) failFast('后端进程异常退出');
  });
}

function startFrontend() {
  if (!fs.existsSync(frontendServer)) {
    throw new Error(`未找到前端服务: ${frontendServer}`);
  }
  // 用 Electron 自带的 Node 运行 Next standalone server.js，
  // 无需随包分发独立的 node.exe。
  frontendProc = spawn(process.execPath, [frontendServer], {
    cwd: path.dirname(frontendServer),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(FRONTEND_PORT),
      HOSTNAME: '127.0.0.1',
    },
    windowsHide: true,
  });
  frontendProc.stdout.on('data', (d) => log('frontend:', String(d).trim()));
  frontendProc.stderr.on('data', (d) => log('frontend!:', String(d).trim()));
  frontendProc.on('exit', (code) => {
    log(`frontend exited (${code})`);
    frontendProc = null;
    if (!quitting) failFast('前端进程异常退出');
  });
}

function failFast(message) {
  log(message);
  if (mainWindow && !mainWindow.isDestroyed()) {
    dialog.showErrorBox('VideoClaw 启动失败', message);
  }
  app.quit();
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 940,
    minWidth: 1180,
    minHeight: 720,
    title: 'VideoClaw',
    backgroundColor: '#0d0f14',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // 仅放行本机服务地址，外链走系统浏览器
    if (url.startsWith(FRONTEND_URL)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  await mainWindow.loadURL(FRONTEND_URL);
}

function setupAutoUpdater() {
  if (!isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.on('update-downloaded', () => {
      log('update downloaded');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update-downloaded');
      }
      // 静默安装：退出并安装，用户数据保留
      autoUpdater.quitAndInstall(false, true);
    });
    autoUpdater.on('error', (err) => log('updater error:', err?.message));
    autoUpdater.checkForUpdatesAndNotify().catch((e) => log('check updates:', e?.message));
  } catch (e) {
    log('updater unavailable:', e?.message);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const extraEnv = setupDataDir();
      startBackend(extraEnv);
      startFrontend();
      await Promise.all([
        waitUntilHealthy(`${BACKEND_URL}/api/health`, 120_000),
        waitUntilHealthy(FRONTEND_URL, 60_000),
      ]);
      await createWindow();
      setupAutoUpdater();
    } catch (e) {
      failFast(e?.message || String(e));
    }
  });
}

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('quit', () => {
  for (const proc of [backendProc, frontendProc]) {
    if (proc && proc.pid) {
      try {
        if (process.platform === 'win32') {
          // PyInstaller 后端带子进程，需整棵进程树一起杀
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        } else {
          proc.kill();
        }
      } catch {
        /* ignore */
      }
    }
  }
});
