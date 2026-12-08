const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const ZIP = require('../js/vendor/jszip.min.js');
let browser;
before(async () => { browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' }); });
after(async () => { await browser?.close(); });
const escape = text => text.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
const paragraph = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${escape(text)}</w:t></w:r></w:p>`;
async function fixture({ manual = false, zh = false, version = '1.1.7', extra = true, quick = true, calibration = true, points = '999' } = {}) {
  const zip = new ZIP();
  let body = paragraph(`Software V${version} · Release date 2026-12-03`);
  if (manual) {
    body += paragraph(zh ? '简介' : 'Introduction', 'Heading1');
    body += paragraph(zh ? '新版中文手册正文，介绍最新设备与操作。'.repeat(6) : 'Updated manual introduction describing the current device, configuration, and workflow. '.repeat(2));
    if (quick) body += paragraph(zh ? '3. 快速开始' : '3. Quick Start', 'CustomHeading') + paragraph(zh ? '中文版快速开始' : 'English quick start');
    if (calibration) body += paragraph(zh ? '7. 力值标定与触觉置零' : '7. Force Calibration and Tactile Zeroing', 'Heading1') + paragraph('Calibration content');
    body += paragraph(zh ? '11. CSV 数据格式' : '11. CSV Data Format', 'Heading1') + paragraph('UNVISITED_SEARCH_TOKEN_' + version) + paragraph('11.1 Updated fields', 'Heading2');
    if (extra) body += paragraph(zh ? '18. 新增功能' : '18. New features', 'Heading1') + paragraph('NEW_CHAPTER_' + version);
  } else {
    body += paragraph(zh ? '产品介绍中文内容，来自当前产品文档。'.repeat(8) : 'Current product overview from the published source with updated measurements and specifications. '.repeat(2));
    const rows = zh ? [['参数', '规格'], ['每只手套的感知点数', points], ['采样率', '360 Hz'], ['手套重量', '70 g']] : [['Parameter', 'Specification'], ['Sensing points per glove', points], ['Sampling rate', '360 Hz'], ['Glove weight', '70 g']];
    body += '<w:tbl>' + rows.map(row => '<w:tr>' + row.map(cell => '<w:tc>' + paragraph(cell) + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>';
    body += paragraph(`Specifications based on software V${version}. Dec 2026.`);
  }
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  zip.file('word/styles.xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:styleId="CustomHeading"><w:basedOn w:val="Heading1"/></w:style><w:style w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>');
  return zip.generateAsync({ type: 'nodebuffer' });
}
async function open(t, { real = false, hash = '', locale = 'en-US' } = {}) {
  const context = await browser.newContext({ locale, viewport: { width: 1440, height: 1000 } });
  t.after(() => context.close());
  const files = new Map();
  for (const name of ['manual', 'capacitive', 'piezoresistive']) for (const zh of [false, true]) {
    const file = name + (zh ? '-zh' : '') + '.docx';
    files.set(file, real ? await fs.readFile(path.join(__dirname, '../downloads', file)) : await fixture({ manual: name === 'manual', zh }));
  }
  const failures = new Set();
  const requests = [];
  await context.route('https://fixture.test/**', route => route.fulfill({ path: path.join(__dirname, '..', new URL(route.request().url()).pathname) }));
  await context.route('https://oss.fulai.studio/**', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.includes('/documents/')) return route.fulfill({ status: 404 });
    const file = url.pathname.split('/').pop();
    requests.push({ file, method: route.request().method(), url: url.href });
    const bytes = files.get(file);
    if (failures.has(file) || !bytes) return route.fulfill({ status: 404 });
    const etag = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
    return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', headers: { ETag: etag, 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag,Last-Modified' }, body: route.request().method() === 'HEAD' ? '' : bytes });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No browser script errors'));
  await page.goto('https://fixture.test/index.html' + hash);
  await settled(page);
  return { page, context, files, failures, requests };
}
async function settled(page) {
  await page.waitForFunction(() => document.querySelector('#document-refresh')?.disabled === false);
}
async function refresh(page) {
  await page.evaluate(() => { location.hash = '#sources'; });
  await page.locator('#document-refresh').click();
  await settled(page);
}

test('All sections, new chapters, search, summaries, specifications and downloads follow replacements', async t => {
  const { page, files, requests } = await open(t, { hash: '#manual-chapter-18' });
  assert.match(await page.locator('#document-sync-status').textContent(), /3\/3/);
  assert.equal(await page.locator('.doc-page.active').getAttribute('id'), 'manual-chapter-18');
  assert.match(await page.locator('#csv').textContent(), /UNVISITED_SEARCH_TOKEN_1.1.7/);
  assert.match(await page.locator('.model-card.capacitive .model-specs').textContent(), /999/);
  assert.match(await page.locator('#comparison').textContent(), /360 Hz/);
  assert.match(await page.locator('.version-badge').textContent(), /1.1.7/);
  assert.ok(requests.filter(r => r.method === 'GET').every(r => !r.file.includes('-zh')));
  await page.locator('#search-trigger').click();
  await page.locator('#search-input').fill('UNVISITED_SEARCH_TOKEN_1.1.7');
  await page.waitForFunction(() => document.querySelector('#search-results').textContent.includes('UNVISITED_SEARCH_TOKEN_1.1.7'));
  await page.keyboard.press('Escape');
  files.set('manual.docx', await fixture({ manual: true, version: '1.1.8', quick: false, extra: false, calibration: false }));
  files.set('capacitive.docx', await fixture({ version: '1.1.8', points: '1234' }));
  await refresh(page);
  assert.equal(await page.locator('#manual-chapter-18').count(), 0);
  assert.doesNotMatch(await page.locator('#quick-start').textContent(), /English quick start/);
  assert.equal(await page.locator('#document-manual-nav a[href="#quick-start"]').count(), 0);
  assert.equal(await page.locator('.sidebar a[data-page="quick-start"]').isVisible(), true, 'Familiar navigation stays available for removed chapters');
  assert.match(await page.locator('#csv').textContent(), /UNVISITED_SEARCH_TOKEN_1.1.8/);
  assert.match(await page.locator('#comparison').textContent(), /1234/);
  assert.match(await page.locator('.version-badge').textContent(), /1.1.8/);
  assert.match(await page.locator('#sources a[data-zh-href$="/manual-zh.docx"]').getAttribute('href'), /documents\/manual.docx\?v=/);
  files.set('manual.docx', await fixture({ manual: true, version: '1.1.9' }));
  await refresh(page);
  assert.equal(await page.locator('#calibration .calibration-downloads').count(), 1, 'Reintroduced chapters keep interactive downloads');
  await page.locator('#search-trigger').click();
  await page.locator('#search-input').fill('Capacitive specification discrepancy');
  await page.waitForFunction(() => document.querySelector('#search-status').textContent === 'No matching passages');
  await page.keyboard.press('Escape');
  await page.selectOption('#language-mode', 'zh');
  await settled(page);
  assert.match(await page.locator('#quick-start').textContent(), /中文版快速开始/);
  assert.doesNotMatch(await page.locator('#comparison').textContent(), /1234/);
  assert.match(await page.locator('#sources a[data-zh-href$="/manual-zh.docx"]').getAttribute('href'), /documents\/manual-zh.docx\?v=/);
});

test('Failed or invalid files retain the last successful source, and language failures use their own bundled copy', async t => {
  const { page, files, failures } = await open(t);
  failures.add('manual.docx');
  files.set('capacitive.docx', Buffer.from('<html>not a Word file</html>'));
  await refresh(page);
  assert.match(await page.locator('#document-sync-status').textContent(), /Could not update/);
  assert.match(await page.locator('#csv').textContent(), /UNVISITED_SEARCH_TOKEN/);
  assert.match(await page.locator('.model-card.capacitive .model-specs').textContent(), /999/);
  failures.add('manual-zh.docx');
  await page.selectOption('#language-mode', 'zh');
  await settled(page);
  assert.doesNotMatch(await page.locator('#csv').textContent(), /UNVISITED_SEARCH_TOKEN/);
  assert.equal(await page.locator('#sources a[data-zh-href$="/manual-zh.docx"]').getAttribute('href'), 'downloads/manual-zh.docx');
  assert.match(await page.locator('#document-sync-status').textContent(), /暂时无法更新/);
  failures.delete('manual-zh.docx');
  await refresh(page);
  assert.match(await page.locator('#document-sync-status').textContent(), /3\/3/);
  assert.match(await page.locator('#quick-start').textContent(), /中文版快速开始/);
});

test('Returning to the tab detects replacements and unchanged objects avoid GET downloads', async t => {
  const { page, files, requests } = await open(t);
  const firstGets = requests.filter(r => r.method === 'GET').length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await settled(page);
  assert.equal(requests.filter(r => r.method === 'GET').length, firstGets);
  files.set('manual.docx', await fixture({ manual: true, version: '2.0.0' }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await settled(page);
  assert.match(await page.locator('.version-badge').textContent(), /2.0.0/);
  assert.equal(requests.filter(r => r.method === 'GET').length, firstGets + 1);
});

test('A Chinese-first session restores English titles and ignores late requests from the previous language', async t => {
  const { page, context, failures } = await open(t, { locale: 'zh-CN' });
  failures.add('manual.docx');
  await page.selectOption('#language-mode', 'en');
  await settled(page);
  assert.equal(await page.locator('#quick-start').getAttribute('data-title'), 'Quick start');
  assert.doesNotMatch(await page.locator('#quick-start').textContent(), /中文版快速开始/);
  failures.delete('manual.docx');
  let signalRequest;
  const requested = new Promise(resolve => { signalRequest = resolve; });
  let releaseRequest;
  const released = new Promise(resolve => { releaseRequest = resolve; });
  await context.route('**/documents/manual.docx?*', async route => {
    signalRequest();
    await released;
    try { await route.fulfill({ body: await fixture({ manual: true, version: '9.9.9' }) }); } catch { /* cancelled request */ }
  });
  await page.evaluate(() => { location.hash = '#sources'; });
  await page.locator('#document-refresh').click();
  await requested;
  await page.selectOption('#language-mode', 'zh');
  releaseRequest();
  await settled(page);
  assert.match(await page.locator('#quick-start').textContent(), /中文版快速开始/);
  assert.doesNotMatch(await page.locator('.version-badge').textContent(), /9.9.9/);
});

test('Automatic sixty-second checks still update when HEAD is unavailable', async t => {
  const { page, context, files } = await open(t);
  await page.clock.install();
  // Install the clock before reload so the application's interval is controlled.
  await page.reload();
  await settled(page);
  await context.route('**/documents/**', route => route.request().method() === 'HEAD' ? route.abort('failed') : route.fallback());
  files.set('manual.docx', await fixture({ manual: true, version: '3.0.0' }));
  await page.clock.fastForward(60000);
  await settled(page);
  assert.match(await page.locator('.version-badge').textContent(), /3.0.0/);
});

test('The six existing Word files render images, tables and navigation in both languages', async t => {
  const { page, context } = await open(t, { real: true, hash: '#calibration' });
  const baseline = await context.newPage();
  await baseline.route('**/js/oss-documents.js*', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await baseline.goto('https://fixture.test/index.html#calibration');
  const navigationSnapshot = current => current.locator('.sidebar .nav-group').evaluateAll(groups => groups.map(group => ({
    title: group.querySelector('p').textContent.trim(),
    hidden: group.hidden,
    links: [...group.querySelectorAll('a')].map(link => ({
      id: link.dataset.page,
      text: link.textContent.replace(/\s+/g, ' ').trim(),
      href: link.getAttribute('href'),
      hidden: link.hidden,
      icon: link.querySelector('svg')?.outerHTML,
      badge: link.querySelector('.nav-badge')?.textContent
    }))
  })));
  for (const lang of ['en', 'zh']) {
    if (lang === 'zh') {
      await page.selectOption('#language-mode', lang);
      await baseline.selectOption('#language-mode', lang);
      await settled(page);
    }
    assert.match(await page.locator('#document-sync-status').textContent(), /3\/3/);
    assert.equal(await page.locator('#document-manual-nav').count(), 0, 'Existing documents use the original grouped navigation');
    assert.deepEqual(await navigationSnapshot(page), await navigationSnapshot(baseline), 'Groups, order, labels, icons and badges match the previous layout');
    assert.equal(await page.locator('.hero-copy').innerHTML(), await baseline.locator('.hero-copy').innerHTML(), 'The short hero introduction and original markup stay intact');
    assert.equal(await page.locator('.overview-stats > div').count(), 3);
    assert.match(await page.locator('.overview-stats').textContent(), /7/);
    assert.doesNotMatch(await page.locator('.overview-stats').textContent(), /V1\.1/);
    assert.equal(await page.locator('#sources #document-refresh').count(), 1, 'Update controls belong to the document library');
    assert.equal(await page.locator('#calibration .page-heading').innerHTML(), await baseline.locator('#calibration .page-heading').innerHTML(), 'Original chapter header and typography are preserved');
    const style = (current, selector) => current.locator(selector).first().evaluate(el => {
      const css = getComputedStyle(el);
      return ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'marginTop', 'marginBottom', 'paddingTop', 'borderTopWidth'].map(key => css[key]);
    });
    assert.deepEqual(await style(page, '#calibration .word-source > p'), await style(baseline, '#calibration > p'), 'Body text uses the original formatting');
    assert.deepEqual(await style(page, '#calibration .word-source > h2'), await style(baseline, '#calibration > h2'), 'Section headings use the original formatting');
    await page.evaluate(() => { location.hash = '#overview'; });
    await baseline.evaluate(() => { location.hash = '#overview'; });
    await page.locator('#overview').waitFor({ state: 'visible' });
    await baseline.locator('#overview').waitFor({ state: 'visible' });
    for (const width of [1440, 2560, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await baseline.setViewportSize({ width, height: 1000 });
      for (const selector of ['.hero', '.hero-copy > p', '.hero-actions', '.hero-visual', '.overview-stats', '.model-grid']) {
        const actual = await page.locator(selector).boundingBox();
        const expected = await baseline.locator(selector).boundingBox();
        for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) < 1, `${lang}, ${width}px: ${selector} ${key} matches original layout (${actual[key]} vs ${expected[key]})`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await baseline.setViewportSize({ width: 1440, height: 1000 });
    assert.ok(await page.locator('.word-source img').count() > 10);
    assert.match(await page.locator('#comparison').textContent(), /290/);
    assert.match(await page.locator('#comparison').textContent(), /562/);
    assert.equal(await page.locator('#calibration .calibration-downloads').count(), 1);
    assert.equal(await page.locator('#checklist .checklist input').count() > 0, true);
    assert.match(await page.locator('.version-badge').textContent(), /1.1.6/);
    await page.evaluate(() => { location.hash = '#capacitive'; });
    await page.locator('#capacitive.word-source, #capacitive .word-source').waitFor({ state: 'visible' });
    for (const name of ['capacitive', 'piezoresistive']) {
      await page.evaluate(id => { location.hash = '#' + id; }, name);
      await page.locator(`#${name}`).waitFor({ state: 'visible' });
      const figures = page.locator(`#${name} .word-source > .product-layout > .figure`);
      assert.equal(await figures.count(), 2, `${name} shows both product figures together`);
      assert.equal(await figures.nth(0).locator('figcaption').count(), 1);
      assert.equal(await figures.nth(1).locator('figcaption').count(), 1);
      const first = await figures.nth(0).boundingBox();
      const second = await figures.nth(1).boundingBox();
      assert.ok(Math.abs(first.y - second.y) < 1, `${name} figures align at the top`);
      assert.ok(Math.abs(first.width - second.width) < 1, `${name} figures occupy equal columns`);
    }
    await page.evaluate(() => { location.hash = '#capacitive'; });
    await page.locator('#capacitive').waitFor({ state: 'visible' });
    await page.locator('#capacitive .word-source img').first().click();
    assert.equal(await page.locator('#image-dialog').getAttribute('open'), '');
    await page.keyboard.press('Escape');
  }
  await fs.mkdir(path.join(__dirname, '../../outputs/oss-verification'), { recursive: true });
  await page.screenshot({ path: path.join(__dirname, '../../outputs/oss-verification/product.png'), fullPage: true });
  await page.evaluate(() => { location.hash = '#calibration'; });
  await page.locator('#calibration').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(__dirname, '../../outputs/oss-verification/chapter.png') });
  await page.evaluate(() => { location.hash = '#comparison'; });
  await page.locator('#comparison').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(__dirname, '../../outputs/oss-verification/comparison.png'), fullPage: true });
  await page.evaluate(() => { location.hash = '#overview'; });
  await page.locator('#overview').waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(__dirname, '../../outputs/oss-verification/home.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile page does not overflow');
});
