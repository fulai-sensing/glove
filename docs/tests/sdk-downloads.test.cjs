const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const ZIP = require('../js/vendor/jszip.min.js');

test('SDK picker reads OSS pages, refreshes replacements and never serves a stale list', async t => {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  t.after(() => browser.close());
  const page = await browser.newPage({locale:'zh-CN'});
  const prefix = 'fulai_sensing_glove/cpp_sdk/';
  const first = 'fulai-tactile-sdk-1.2.3-Windows-x86_64-MSVC.zip';
  const second = 'sub/fulai-tactile-sdk-1.2.3-Linux-arm64-GNU.zip';
  let etag = 'one', mode = 'full';
  const packageBytes = await new ZIP().file('readme.txt', 'fixture').generateAsync({type:'nodebuffer'});
  await page.route('https://fixture.test/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill({path:path.join(__dirname, '..', pathname)});
  });
  await page.route('https://oss.fulai.studio/**', async route => {
    const url = new URL(route.request().url());
    const headers = {'Access-Control-Allow-Origin':'*'};
    if (url.pathname.startsWith('/' + prefix)) return route.fulfill({headers, body:packageBytes, contentType:'application/zip'});
    if (url.searchParams.get('prefix') !== prefix || mode === 'error') return route.fulfill({headers,status:403});
    const next = !url.searchParams.has('continuation-token') && mode === 'full';
    const names = mode === 'empty' ? [] : next ? [first, 'ignore.json'] : [second];
    const body = `<ListBucketResult><EncodingType>url</EncodingType>${names.map(n => `<Contents><Key>${encodeURIComponent(prefix+n)}</Key><Size>123</Size><ETag>${etag}</ETag></Contents>`).join('')}<IsTruncated>${next}</IsTruncated>${next ? '<NextContinuationToken>page2</NextContinuationToken>' : ''}</ListBucketResult>`;
    await route.fulfill({headers,contentType:'application/xml',body});
  });
  await page.goto('https://fixture.test/index.html#sources');
  const $ = id => page.locator('#sdk-' + id);
  await page.waitForFunction(() => !document.querySelector('#sdk-bundle').disabled && document.querySelector('#sdk-list').children.length === 2);
  assert.equal(await $('title').textContent(), 'C++ SDK v1.2.3');
  await $('search').fill('Windows MSVC'); await $('all').check();
  assert.equal(await $('list').locator('.calibration-file:visible').count(), 1);
  const download = page.waitForEvent('download'); await $('bundle').click();
  const archive = await ZIP.loadAsync(await fs.readFile(await (await download).path()));
  for (const name of [first,second]) assert.deepEqual(await archive.file(name).async('nodebuffer'),packageBytes);
  etag = 'two'; await $('refresh').click();
  await page.waitForFunction(() => document.querySelector('#sdk-list a')?.href.endsWith('v=two'));
  assert.equal(await $('list').locator(':checked').count(), 0);
  mode = 'error'; await $('refresh').click(); await page.waitForFunction(() => document.querySelector('#sdk-feedback').textContent.includes('OSS'));
  assert.equal(await $('list').locator('a').count(),0); assert.ok(await $('bundle').isDisabled());
  mode = 'empty'; await $('refresh').click(); await page.waitForFunction(() => document.querySelector('#sdk-feedback').textContent.includes('暂无'));
  assert.equal(await $('title').textContent(), 'C++ SDK');
});
