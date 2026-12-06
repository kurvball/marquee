const { app, BrowserWindow } = require('electron');
const { autoUpdater } = require('electron-updater');

app.whenReady().then(() => {
  new BrowserWindow({ width: 480, height: 320 }).loadFile('site/index.html');
  autoUpdater.channel = process.env.FIXTURE_CHANNEL ?? 'latest';
  autoUpdater.checkForUpdatesAndNotify();
});
