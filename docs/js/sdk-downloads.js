/* SDK files use the calibration picker layout, with an independent selection. */
(() => {
  'use strict';
  const picker = document.getElementById('sdk-picker');
  const get = id => picker.querySelector('#sdk-' + id);
  const search = get('search'), all = get('all'), selected = get('download');
  const bundle = get('bundle'), clear = get('clear'), t = window.FulaiI18n.t;
  const rows = [...picker.querySelectorAll('.calibration-file')].map(row => {
    const box = row.querySelector('input'), link = row.querySelector('a');
    box.hidden = false;
    return {row, box, link, name: link.download, text: row.textContent.toLowerCase()};
  });
  let busy = false, message = '';
  function render() {
    const query = search.value.toLowerCase().trim().split(/\s+/);
    const count = rows.filter(x => x.box.checked).length;
    rows.forEach(x => { x.row.hidden = !query.every(word => x.text.includes(word)); x.box.disabled = busy; });
    const visible = rows.filter(x => !x.row.hidden), checked = visible.filter(x => x.box.checked).length;
    all.checked = visible.length > 0 && checked === visible.length;
    all.indeterminate = checked > 0 && checked < visible.length;
    all.disabled = busy || !visible.length;
    selected.disabled = clear.disabled = busy || !count;
    bundle.disabled = busy;
    get('empty').hidden = !!visible.length;
    get('count').textContent = t('{count} selected · {visible} / {total} shown', {count,visible:visible.length,total:rows.length});
    selected.textContent = t('Download selected ({count})', {count});
    get('feedback').textContent = message ? t(message) : '';
  }
  function changed() { if (!busy) message = ''; render(); }
  all.onchange = () => { rows.filter(x => !x.row.hidden).forEach(x => { x.box.checked = all.checked; }); changed(); };
  rows.forEach(x => x.box.onchange = changed);
  search.oninput = changed;
  clear.onclick = () => { rows.forEach(x => { x.box.checked = false; }); changed(); };
  async function save(files) {
    if (busy || !files.length) return;
    if (files.length === 1) { message = ''; render(); files[0].link.click(); return; }
    busy = true; message = 'Preparing download…'; render();
    try {
      const zip = new window.JSZip();
      for (const file of files) {
        const response = await fetch(file.link.href, {credentials:'omit'});
        if (!response.ok) throw Error(String(response.status));
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Reject an HTML error response even if the CDN returns HTTP 200.
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw Error('Expected ZIP');
        zip.file(file.name, bytes);
      }
      const url = URL.createObjectURL(await zip.generateAsync({type:'blob',compression:'STORE'}));
      const link = document.createElement('a');
      link.href = url; link.download = 'fulai-tactile-sdk-' + (files.length === rows.length ? 'all' : 'selected') + '.zip';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      message = '';
    } catch { message = 'Batch download unavailable. Retry or use the download arrow beside each file.'; }
    finally { busy = false; render(); }
  }
  selected.onclick = () => save(rows.filter(x => x.box.checked));
  bundle.onclick = () => save(rows);
  window.addEventListener('fulai-languagechange', render);
  get('local-hint').hidden = location.protocol !== 'file:';
  get('toolbar').hidden = get('actions').hidden = false;
  render();
})();
