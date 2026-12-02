const { chromium } = require('/opt/npm-tools/node_modules/playwright');
(async () => { const b = await chromium.launch();
  for (const [f, w, h, transparent] of [['profile',800,800],['watermark',150,150,true],['banner',2560,1440],['banner-guide',2560,1440]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.goto('file://' + __dirname + '/' + f + '.html'); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300);
    await p.screenshot({ path: f + '.png', omitBackground: !!transparent }); await p.close(); }
  await b.close(); })();
