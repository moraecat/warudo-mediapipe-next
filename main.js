const path = require('path');
const { pathToFileURL } = require('url');
const { app, ipcMain, BrowserWindow, protocol, net, session } = require('electron');

// file:// 페이지에서는 fetch가 막히므로 앱 전용 스킴으로 서빙 (wasm/.task 로딩용)
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('force_high_performance_gpu');

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 320,
    height: 240,
    title: 'Warudo MediaPipe Tracker',
    icon: path.join(__dirname, 'app', 'favicon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
    },
  });
  mainWindow.setMinimizable(false);
  mainWindow.setMenuBarVisibility(false);
  if (process.env.TRACKER_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  const testParam = process.env.TEST_IMAGE ? `?test=${encodeURIComponent(process.env.TEST_IMAGE)}` : '';
  mainWindow.loadURL('app://bundle/index.html' + testParam);
  mainWindow.webContents.setBackgroundThrottling(false);
}

app.whenReady().then(() => {
  // 로컬 카메라 접근 허용 (Electron은 OS 권한만 있으면 프롬프트 없이 동작)
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media');
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');

  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const target = path.join(__dirname, 'app', decodeURIComponent(pathname));
    // 앱 디렉토리 밖 접근 차단
    if (!target.startsWith(path.join(__dirname, 'app'))) {
      return new Response('forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).toString());
  });

  ipcMain.on('set-aspect-ratio', (event, aspectRatio) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) win.setAspectRatio(aspectRatio);
  });

  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});
