// Renders public/icon.svg to icon.png and icon.ico. Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'public');
const icoSizes = [16, 24, 32, 48, 64, 128, 256];

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,');
  const svg = fs.readFileSync(path.join(dir, 'icon.svg')).toString('base64');
  const render = async (size) => {
    const url = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = ${size};
        c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size});
        resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Could not load icon.svg'));
      img.src = 'data:image/svg+xml;base64,${svg}';
    })`);
    return Buffer.from(url.split(',')[1], 'base64');
  };

  fs.writeFileSync(path.join(dir, 'icon.png'), await render(1024));

  // ICO: 6-byte header, one 16-byte entry per image, then the PNG data.
  const images = [];
  for (const size of icoSizes) images.push(await render(size));
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((png, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(icoSizes[i] % 256, at); // 0 means 256
    head.writeUInt8(icoSizes[i] % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([head, ...images]));
  app.quit();
});
