'use strict';
const $ = s => document.querySelector(s);
const BOOK_CACHE = 'xinbian-books-v1';
let BOOKS = [];
let curCat = '全部';
let curBook = null;
let downloading = false;
let abortCtl = null;

const fmtMB = n => (n/1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB';
const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

/* ---------- 书架渲染 ---------- */
function renderChips(){
  const cats = ['全部', ...new Set(BOOKS.map(b => b.cat))];
  $('#chips').innerHTML = cats.map(c =>
    `<button class="chip${c===curCat?' on':''}" data-cat="${c}">${c}</button>`).join('');
  document.querySelectorAll('.chip').forEach(el => el.onclick = () => { curCat = el.dataset.cat; renderChips(); applyFilter(); });
}
function renderShelves(){
  const cats = [...new Set(BOOKS.map(b => b.cat))];
  $('#shelves').innerHTML = cats.map(cat => {
    const list = BOOKS.filter(b => b.cat === cat);
    return `<section class="shelf" data-cat="${cat}">
      <div class="shelf-head"><span class="plate">${cat}</span><span class="cnt">${list.length} 本</span></div>
      <div class="books">${list.map(b => `
        <button class="book" data-id="${b.id}" aria-label="${b.title}">
          <span class="cover"><img src="${b.cover}" alt="${b.title}封面" loading="lazy"><span class="offmark">已离线</span></span>
          <span class="btitle">${b.title}</span>
          <span class="bmeta">${b.pages ? b.pages + ' 页 · ' : ''}${fmtMB(b.size)}</span>
        </button>`).join('')}
      </div><div class="plank"></div></section>`;
  }).join('');
  document.querySelectorAll('.book').forEach(el => el.onclick = () => openSheet(BOOKS.find(b => b.id === el.dataset.id)));
}
function applyFilter(){
  const q = $('#q').value.trim();
  let visible = 0;
  document.querySelectorAll('.shelf').forEach(shelf => {
    let n = 0;
    shelf.querySelectorAll('.book').forEach(el => {
      const b = BOOKS.find(x => x.id === el.dataset.id);
      const show = (curCat === '全部' || b.cat === curCat) && (!q || b.title.includes(q) || b.cat.includes(q));
      el.style.display = show ? '' : 'none';
      if (show) n++;
    });
    shelf.style.display = n ? '' : 'none';
    visible += n;
  });
  $('#empty').style.display = visible ? 'none' : 'block';
}
$('#q').addEventListener('input', applyFilter);

/* ---------- 离线缓存 ---------- */
async function cachedIds(){
  if (!('caches' in window)) return new Set();
  const cache = await caches.open(BOOK_CACHE);
  const keys = await cache.keys();
  const urls = new Set(keys.map(r => new URL(r.url).pathname));
  return new Set(BOOKS.filter(b => [...urls].some(u => u.endsWith('/' + b.file))).map(b => b.id));
}
async function refreshOfflineUI(){
  const ids = await cachedIds();
  document.querySelectorAll('.book').forEach(el => el.classList.toggle('cached', ids.has(el.dataset.id)));
  const total = BOOKS.reduce((s,b) => s + b.size, 0);
  const got = BOOKS.filter(b => ids.has(b.id)).reduce((s,b) => s + b.size, 0);
  const btn = $('#btnAll');
  if (!downloading){
    if (ids.size === BOOKS.length){
      $('#offTitle').innerHTML = '离线书柜 <span class="done-badge">✓ 全部已存好</span>';
      $('#offStat').textContent = `共 ${BOOKS.length} 本 · ${fmtMB(total)}，断网也能看、也能下载。`;
      btn.textContent = '重新检查更新';
    } else {
      $('#offTitle').textContent = '离线书柜';
      $('#offStat').textContent = `已存 ${ids.size} / ${BOOKS.length} 本（${fmtMB(got)} / ${fmtMB(total)}）`;
      btn.textContent = ids.size ? '继续离线下载' : `全部离线下载（${fmtMB(total)}）`;
    }
  }
  return ids;
}
async function downloadBook(b, onProgress){
  const cache = await caches.open(BOOK_CACHE);
  const url = new URL(b.file, location.href).href;
  if (await cache.match(url)) { onProgress && onProgress(b.size, b.size); return true; }
  const res = await fetch(url, { signal: abortCtl ? abortCtl.signal : undefined });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const reader = res.body.getReader();
  const chunks = []; let got = 0;
  for (;;){
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    onProgress && onProgress(got, b.size);
  }
  const blob = new Blob(chunks, { type: b.type === 'pdf' ? 'application/pdf' : 'text/html' });
  await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type, 'Content-Length': String(blob.size) } }));
  return true;
}
async function downloadAll(){
  if (downloading) return;
  if (!navigator.onLine){ $('#offStat').textContent = '现在没网，连上网再下载。已存好的书断网照样能看。'; return; }
  downloading = true;
  abortCtl = new AbortController();
  $('#btnAll').style.display = 'none';
  $('#btnPause').style.display = '';
  $('#bar').style.display = 'block';
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
  const ids = await cachedIds();
  const todo = BOOKS.filter(b => !ids.has(b.id));
  const totalBytes = todo.reduce((s,b) => s + b.size, 0) || 1;
  let doneBytes = 0, failed = [];
  for (const b of todo){
    if (abortCtl.signal.aborted) break;
    try{
      await downloadBook(b, got => {
        const pct = Math.min(100, (doneBytes + got) / totalBytes * 100);
        $('#barFill').style.width = pct + '%';
        $('#offStat').textContent = `正在存《${b.title}》… 整体 ${pct.toFixed(0)}%（${fmtMB(doneBytes + got)} / ${fmtMB(totalBytes)}），别关页面`;
      });
      doneBytes += b.size;
    }catch(e){
      if (abortCtl.signal.aborted) break;
      failed.push(b.title);
    }
    await refreshOfflineUI();
  }
  downloading = false;
  $('#btnAll').style.display = '';
  $('#btnPause').style.display = 'none';
  const now = await refreshOfflineUI();
  if (abortCtl.signal.aborted){
    $('#offStat').textContent = `已暂停。已存 ${now.size} / ${BOOKS.length} 本，点「继续离线下载」接着存，不用重来。`;
  } else if (failed.length){
    $('#offStat').textContent = `有 ${failed.length} 本没存上（${failed.join('、')}），检查网络后点「继续离线下载」重试。`;
  } else if (now.size === BOOKS.length){
    $('#barFill').style.width = '100%';
    $('#offStat').innerHTML = '<span class="done-badge">✓ 全部存好了。</span>现在可以开飞行模式试试，书柜照样能看、能下载。';
  }
}
$('#btnAll').onclick = downloadAll;
$('#btnPause').onclick = () => { if (abortCtl) abortCtl.abort(); };

/* ---------- 详情抽屉 ---------- */
async function openSheet(b){
  curBook = b;
  $('#shCover').src = b.cover;
  $('#shTitle').textContent = b.title;
  const ids = await cachedIds();
  $('#shInfo').innerHTML =
    `${b.cat}${b.tag ? ' · ' + b.tag : ''}<br>` +
    `${b.pages ? '共 ' + b.pages + ' 页 · ' : '网页版 · '}大小 ${fmtMB(b.size)}<br>` +
    (ids.has(b.id) ? '<span class="done-badge">✓ 已存到手机，断网可看</span>' : '还没存到手机，联网时可看');
  $('#shCache').textContent = ids.has(b.id) ? '这本已经离线了 ✓' : '只把这本存到手机（离线）';
  $('#mask').classList.add('on');
  $('#sheet').classList.add('on');
  $('#sheet').setAttribute('aria-hidden','false');
}
function closeSheet(){
  $('#mask').classList.remove('on');
  $('#sheet').classList.remove('on');
  $('#sheet').setAttribute('aria-hidden','true');
}
$('#mask').onclick = closeSheet;
$('#shRead').onclick = () => { closeSheet(); openReader(curBook); };
$('#shDownload').onclick = () => downloadFile(curBook);
$('#shCache').onclick = async () => {
  const b = curBook;
  $('#shCache').textContent = '正在存…';
  try{
    abortCtl = new AbortController();
    await downloadBook(b, got => { $('#shCache').textContent = `正在存… ${Math.round(got/b.size*100)}%`; });
    $('#shCache').textContent = '这本已经离线了 ✓';
    await refreshOfflineUI(); openSheet(b);
  }catch(e){ $('#shCache').textContent = '没存上，检查网络再点一次'; }
};

/* ---------- 下载文件 ---------- */
async function downloadFile(b){
  try{
    let blob = null;
    if ('caches' in window){
      const cache = await caches.open(BOOK_CACHE);
      const hit = await cache.match(new URL(b.file, location.href).href);
      if (hit) blob = await hit.blob();
    }
    if (!blob){
      const res = await fetch(b.file);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      blob = await res.blob();
    }
    const file = new File([blob], b.downloadName, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })){
      await navigator.share({ files: [file], title: b.title });
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = b.downloadName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }catch(e){
    if (e && e.name === 'AbortError') return; // 用户取消分享
    alert('下载没成功：' + (navigator.onLine ? '请再试一次' : '现在断网，这本还没存到手机，先联网把它离线下载'));
  }
}

/* ---------- 阅读器 ---------- */
let pdfDoc = null, zoomStep = 0, pageObserver = null, renderToken = 0;
const ZOOMS = [1, 1.5, 2.2, 3];
async function openReader(b){
  curBook = b; zoomStep = 0; renderToken++;
  $('#reader').classList.add('on');
  document.body.style.overflow = 'hidden';
  $('#rTitle').textContent = b.title;
  $('#rPage').textContent = '';
  const body = $('#rBody');
  if (b.type === 'html'){
    body.style.padding = '0';
    body.innerHTML = `<iframe src="${b.file}" title="${b.title}"></iframe>`;
    return;
  }
  body.style.padding = '';
  body.innerHTML = '<div class="rload">正在打开《' + b.title + '》…<br>第一次打开要加载一下，存到手机后就快了</div>';
  try{
    if (!window.pdfjsLib) throw new Error('阅读器没加载好');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
    let data = null;
    if ('caches' in window){
      const cache = await caches.open(BOOK_CACHE);
      const hit = await cache.match(new URL(b.file, location.href).href);
      if (hit) data = await hit.arrayBuffer();
    }
    const task = data ? pdfjsLib.getDocument({ data }) : pdfjsLib.getDocument(b.file);
    pdfDoc = await task.promise;
    await layoutPages(b);
  }catch(e){
    body.innerHTML = '<div class="rload">这本没打开。' + (navigator.onLine ? '请返回书柜再试一次，或点右上角下载后看。' : '现在断网，这本还没存到手机，先联网离线下载它。') + '</div>';
  }
}
async function layoutPages(b){
  const token = ++renderToken;
  const body = $('#rBody');
  const first = await pdfDoc.getPage(1);
  const vp1 = first.getViewport({ scale: 1 });
  const avail = Math.min(body.clientWidth - 20, 860);
  const cssW = Math.round(avail * ZOOMS[zoomStep]);
  const ratio = vp1.height / vp1.width;
  body.innerHTML = '';
  const boxes = [];
  for (let i = 1; i <= pdfDoc.numPages; i++){
    const box = document.createElement('div');
    box.className = 'pagebox';
    box.style.width = cssW + 'px';
    box.style.height = Math.round(cssW * ratio) + 'px';
    box.dataset.page = i;
    box.innerHTML = `<div class="ph">第 ${i} 页</div>`;
    body.appendChild(box);
    boxes.push(box);
  }
  $('#rPage').textContent = '1 / ' + pdfDoc.numPages;
  if (pageObserver) pageObserver.disconnect();
  pageObserver = new IntersectionObserver(entries => {
    for (const en of entries){
      if (en.isIntersecting){
        renderPage(+en.target.dataset.page, en.target, cssW, token);
        $('#rPage').textContent = en.target.dataset.page + ' / ' + pdfDoc.numPages;
      }
    }
  }, { root: body, rootMargin: '900px 0px' });
  boxes.forEach(x => pageObserver.observe(x));
}
async function renderPage(num, box, cssW, token){
  if (box.dataset.done === String(cssW)) return;
  box.dataset.done = String(cssW);
  try{
    const page = await pdfDoc.getPage(num);
    if (token !== renderToken) return;
    const vp1 = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = cssW / vp1.width * dpr;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    box.style.height = Math.round(cssW * vp1.height / vp1.width) + 'px';
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    if (token !== renderToken) return;
    box.innerHTML = '';
    box.appendChild(canvas);
  }catch(e){ box.dataset.done = ''; }
}
function closeReader(){
  renderToken++;
  if (pageObserver) pageObserver.disconnect();
  $('#reader').classList.remove('on');
  document.body.style.overflow = '';
  $('#rBody').innerHTML = '';
  if (pdfDoc){ pdfDoc.destroy(); pdfDoc = null; }
}
$('#rBack').onclick = closeReader;
$('#rDownload').onclick = () => downloadFile(curBook);
$('#rZoomIn').onclick = () => { if (pdfDoc && zoomStep < ZOOMS.length - 1){ zoomStep++; layoutPages(curBook); } };
$('#rZoomOut').onclick = () => { if (pdfDoc && zoomStep > 0){ zoomStep--; layoutPages(curBook); } };
document.addEventListener('keydown', e => { if (e.key === 'Escape'){ closeReader(); closeSheet(); } });

/* ---------- 启动 ---------- */
(async function init(){
  try{
    const res = await fetch('books.json');
    BOOKS = await res.json();
  }catch(e){
    $('#offStat').textContent = '书单没加载出来，检查网络后刷新。';
    return;
  }
  renderChips();
  renderShelves();
  const ids = await refreshOfflineUI();
  if ('serviceWorker' in navigator){
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
  if (standalone){
    $('#offHint').textContent = '第一次打开会自动把全部教材存进手机，存完后断网也能看、也能下载。下载时别关页面，暂停了也能接着存。';
    if (ids.size < BOOKS.length && navigator.onLine){
      setTimeout(downloadAll, 900);
    }
  }
})();
