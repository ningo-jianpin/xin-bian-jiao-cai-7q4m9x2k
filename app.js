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
  document.querySelectorAll('.book').forEach(el => el.onclick = () => openReader(BOOKS.find(b => b.id === el.dataset.id)));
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

/* ---------- 阅读器: 真翻书 (StPageFlip) + 轻微翻书音效 ---------- */
let pdfDoc = null, pageFlip = null, readerToken = 0;
let pageImages = [];           // 当前书每页的图片 dataURL
let pageAspect = 0.707;        // 页宽/页高
const renderedCache = new Map(); // bookId -> {images, aspect}

/* --- 翻书音效: 合成的纸页声, 轻微 --- */
let audioCtx = null;
let soundOn = localStorage.getItem('xinbian-sound') !== 'off';
function updateSoundBtn(){ $('#rSound').textContent = soundOn ? '音效开' : '音效关'; }
function playFlipSound(){
  if (!soundOn) return;
  try{
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;
    const dur = 0.38;
    const buf = audioCtx.createBuffer(1, audioCtx.sampleRate * dur, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++){
      const k = i / data.length;
      // 纸声: 噪声 + 轻微的刷刷起伏
      data[i] = (Math.random() * 2 - 1) * Math.sin(k * Math.PI) * (0.55 + 0.45 * Math.sin(k * 22));
    }
    const src = audioCtx.createBufferSource(); src.buffer = buf;
    const bp = audioCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(700, t + dur);
    const hp = audioCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 500;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.10, t + 0.07);   // 轻微音量
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bp); bp.connect(hp); hp.connect(gain); gain.connect(audioCtx.destination);
    src.start(t); src.stop(t + dur);
  }catch(e){}
}
$('#rSound').onclick = () => {
  soundOn = !soundOn;
  localStorage.setItem('xinbian-sound', soundOn ? 'on' : 'off');
  updateSoundBtn();
  if (soundOn) playFlipSound();
};
updateSoundBtn();

async function openReader(b){
  curBook = b;
  const token = ++readerToken;
  $('#reader').classList.add('on');
  document.body.style.overflow = 'hidden';
  $('#rTitle').textContent = b.title;
  $('#rPage').textContent = '';
  const stage = $('#rStage');
  if (b.type === 'html'){
    $('#rRailBox').style.display = 'none';
    $('#rZoom').style.display = 'none';
    stage.innerHTML = `<iframe src="${b.file}" title="${b.title}"></iframe>`;
    return;
  }
  $('#rRailBox').style.display = '';
  $('#rZoom').style.display = '';
  stage.innerHTML = '<div class="rload">正在打开《' + b.title + '》…</div>';
  try{
    if (!window.pdfjsLib || !window.St) throw new Error('阅读器没加载好');
    let cached = renderedCache.get(b.id);
    if (!cached){
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
      let data = null;
      if ('caches' in window){
        const cache = await caches.open(BOOK_CACHE);
        const hit = await cache.match(new URL(b.file, location.href).href);
        if (hit) data = await hit.arrayBuffer();
      }
      const task = data ? pdfjsLib.getDocument({ data }) : pdfjsLib.getDocument(b.file);
      pdfDoc = await task.promise;
      if (token !== readerToken) return;
      const first = await pdfDoc.getPage(1);
      const vp1 = first.getViewport({ scale: 1 });
      pageAspect = vp1.width / vp1.height;
      // 按屏幕算渲染宽度: 竖屏整页宽, 横屏半页宽, 留一点清晰度余量
      const stageW = stage.clientWidth || 400;
      const targetW = pdfDoc.numPages <= 30 ? 2000 : 1500;
      pageImages = [];
      for (let i = 1; i <= pdfDoc.numPages; i++){
        if (token !== readerToken) return;
        stage.innerHTML = `<div class="rload">正在装订《${b.title}》…<br>${i} / ${pdfDoc.numPages} 页</div>`;
        const page = await pdfDoc.getPage(i);
        const vp0 = page.getViewport({ scale: 1 });
        const scale = targetW / vp0.width;
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        pageImages.push(canvas.toDataURL('image/jpeg', 0.86));
      }
      cached = { images: pageImages, aspect: pageAspect, doc: pdfDoc };
      renderedCache.clear();               // 只留当前这本, 省内存
      renderedCache.set(b.id, cached);
    } else {
      pageImages = cached.images;
      pageAspect = cached.aspect;
      pdfDoc = cached.doc;
    }
    if (token !== readerToken) return;
    buildFlipBook(b);
  }catch(e){
    stage.innerHTML = '<div class="rload">这本没打开。' + (navigator.onLine ? '请返回书柜再试一次，或点右上角下载后看。' : '现在断网，这本还没存到手机，先联网离线下载它。') + '</div>';
  }
}

let flipMode = '', flipIdx = 0;
function stageMode(){
  const st = $('#rStage');
  return st.clientHeight >= st.clientWidth ? 'portrait' : 'landscape';
}
function buildFlipBook(b, startIdx = 0){
  const stage = $('#rStage');
  flipMode = stageMode();
  if (pageFlip){ try{ pageFlip.destroy(); }catch(e){} pageFlip = null; }
  stage.innerHTML = '<div id="zoomWrap"><div id="flipBook"></div></div><img id="hiImg" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:none;pointer-events:none;will-change:transform">';
  resetPinchZoom();
  const baseW = 496;
  const baseH = Math.round(baseW / pageAspect);
  pageFlip = new St.PageFlip($('#flipBook'), {
    width: baseW, height: baseH,
    size: 'stretch',
    // 按舞台高宽强制: 竖屏单页, 横屏双页(Duo展开竖屏很宽, 不能只看宽度)
    minWidth: flipMode === 'portrait' ? Math.ceil(stage.clientWidth / 2) + 12 : 180,
    maxWidth: pageAspect > 1 ? 900 : 640,
    minHeight: Math.round(250 / pageAspect), maxHeight: Math.round((pageAspect > 1 ? 900 : 640) / pageAspect),
    maxShadowOpacity: 0.42,
    showCover: true,
    mobileScrollSupport: false,
    swipeDistance: 22,
    flippingTime: 680,
    usePortrait: true,
    autoSize: true,
    drawShadow: true
  });
  pageFlip.loadFromImages(pageImages);
  if (startIdx > 0) pageFlip.turnToPage(startIdx);
  // 页码栏缩略图
  $('#rJumpTotal').textContent = '/' + pageImages.length;
  $('#rJump').max = pageImages.length;
  $('#rThumbs').innerHTML = pageImages.map((p,i) =>
    `<button class="thumb" data-i="${i}"><img src="${p}" alt="第${i+1}页" loading="lazy"><i>${i+1}</i></button>`).join('');
  document.querySelectorAll('#rThumbs .thumb').forEach(el => el.onclick = () => {
    const i = +el.dataset.i;
    if (pageFlip && i !== pageFlip.getCurrentPageIndex()) pageFlip.flip(i, 'top');
  });
  pageFlip.on('flip', e => { flipIdx = e.data; syncReaderUI(e.data); });
  let lastState = '';
  pageFlip.on('changeState', e => {
    if (e.data === 'flipping' && lastState !== 'flipping') playFlipSound();
    lastState = e.data;
  });
  flipIdx = pageFlip.getCurrentPageIndex();
  syncReaderUI(flipIdx);
}
function syncReaderUI(idx){
  if (!pageFlip) return;
  const spread = flipMode === 'landscape';
  const n = pageImages.length;
  $('#rPage').textContent = spread && idx > 0 && idx + 1 < n
    ? `${idx+1}–${idx+2} / ${n}` : `${idx+1} / ${n}`;
  $('#rJump').value = idx + 1;
  document.querySelectorAll('#rThumbs .thumb').forEach((el,i) => {
    el.classList.toggle('on', spread ? (i===idx || i===idx+1) : i===idx);
    if (i===idx) el.scrollIntoView({ block:'nearest', behavior:'smooth' });
  });
}
$('#rJump').addEventListener('change', e => {
  if (!pageFlip) return;
  const v = Math.max(1, Math.min(pageImages.length, +e.target.value || 1));
  pageFlip.flip(v - 1, 'top');
});
$('#rRail').onclick = () => {
  $('#rRailBox').classList.toggle('hide');
  setTimeout(() => {
    if (!pageFlip) return;
    if (stageMode() !== flipMode) buildFlipBook(curBook, flipIdx);
    else if (pageFlip.update) pageFlip.update();
  }, 80);
};
let flipResizeTimer = null;
window.addEventListener('resize', () => {
  if (!$('#reader').classList.contains('on') || !pageFlip) return;
  clearTimeout(flipResizeTimer);
  flipResizeTimer = setTimeout(() => {
    if (!pageFlip) return;
    if (stageMode() !== flipMode) buildFlipBook(curBook, flipIdx);
    else if (pageFlip.update) pageFlip.update();
  }, 180);
});

/* 双指缩放 + 放大后单指拖动 + 点击/快速滑动翻页 */
let pinchZoom = 1, pinchPanX = 0, pinchPanY = 0;
function applyPinchZoom(){
  const w = $('#zoomWrap'), hi = $('#hiImg');
  if (!w) return;
  if (hi && pinchZoom > 1.05 && pageImages[flipIdx]){
    hi.src = pageImages[flipIdx]; hi.style.display = 'block';
    hi.style.transform = `translate(${pinchPanX}px,${pinchPanY}px) scale(${pinchZoom})`;
    w.style.visibility = 'hidden';
  } else {
    if (hi) hi.style.display = 'none';
    w.style.visibility = 'visible';
    w.style.transform = `translate(${pinchPanX}px,${pinchPanY}px) scale(${pinchZoom})`;
  }
}
function resetPinchZoom(){ pinchZoom = 1; pinchPanX = 0; pinchPanY = 0; applyPinchZoom(); }
(function(){
  const stage = $('#rStage');
  let pinch = null, pan = null, lastTap = 0, touchStart = null, gestureLock = false;
  stage.addEventListener('touchstart', e => {
    if (e.touches.length === 2){
      gestureLock = true; touchStart = null;
      const [a,b] = e.touches;
      pinch = { d: Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY), z: pinchZoom, px: pinchPanX, py: pinchPanY };
      pan = null;
      e.preventDefault(); e.stopPropagation();
    } else if (e.touches.length === 1){
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
      if (pinchZoom > 1.02){
        pan = { x: e.touches[0].clientX, y: e.touches[0].clientY, px: pinchPanX, py: pinchPanY };
        e.preventDefault(); e.stopPropagation();
      }
    }
  }, { capture:true, passive:false });
  stage.addEventListener('touchmove', e => {
    if (gestureLock && e.touches.length < 2 && pinchZoom <= 1.05){ e.preventDefault(); e.stopPropagation(); return; }
    if (pinch && e.touches.length === 2){
      const [a,b] = e.touches;
      const d = Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
      pinchZoom = Math.max(1, Math.min(3.2, pinch.z * d / pinch.d));
      if (pinchZoom <= 1.02){ pinchPanX = 0; pinchPanY = 0; }
      else { pinchPanX = pinch.px; pinchPanY = pinch.py; }
      applyPinchZoom();
      e.preventDefault(); e.stopPropagation();
    } else if (pan && e.touches.length === 1){
      const limX = stage.clientWidth * (pinchZoom - 1) / 2 + 40;
      const limY = stage.clientHeight * (pinchZoom - 1) / 2 + 40;
      pinchPanX = Math.max(-limX, Math.min(limX, pan.px + e.touches[0].clientX - pan.x));
      pinchPanY = Math.max(-limY, Math.min(limY, pan.py + e.touches[0].clientY - pan.y));
      applyPinchZoom();
      e.preventDefault(); e.stopPropagation();
    }
  }, { capture:true, passive:false });
  stage.addEventListener('touchend', e => {
    if (gestureLock){
      e.preventDefault(); e.stopPropagation();
      if (e.touches.length === 0){
        gestureLock = false; pinch = null; pan = null; touchStart = null;
        if (pinchZoom <= 1.05){ resetPinchZoom(); if (pageFlip) buildFlipBook(curBook, flipIdx); }
      }
      return;
    }
    if (pageFlip && pinchZoom <= 1.02 && touchStart && e.changedTouches.length === 1 && e.touches.length === 0){
      const c = e.changedTouches[0];
      const dx = c.clientX - touchStart.x, dy = c.clientY - touchStart.y, dt = Date.now() - touchStart.t;
      const rect = stage.getBoundingClientRect();
      if (Math.hypot(dx,dy) < 14 && dt < 500){
        if (c.clientX > rect.left + rect.width * 0.42) pageFlip.flipNext('bottom');
        else pageFlip.flipPrev('bottom');
        touchStart = null; e.preventDefault(); e.stopPropagation(); return;
      }
      if (Math.abs(dx) > 70 && Math.abs(dy) < 90 && dt < 700){
        if (dx < 0) pageFlip.flipNext('bottom'); else pageFlip.flipPrev('bottom');
        touchStart = null; e.preventDefault(); e.stopPropagation(); return;
      }
    }
    touchStart = null;
    if (e.touches.length < 2) pinch = null;
    if (e.touches.length === 0){
      pan = null;
      if (pinchZoom <= 1.02 && pinchZoom !== 1) resetPinchZoom();
      const now = Date.now();
      if (now - lastTap < 300 && pinchZoom > 1.02){ resetPinchZoom(); e.preventDefault(); e.stopPropagation(); }
      lastTap = now;
    }
  }, { capture:true, passive:false });
})();
$('#rZoom').onclick = async () => {
  if (!pageFlip || !pdfDoc) return;
  const idx = pageFlip.getCurrentPageIndex();
  $('#zTitle').textContent = curBook.title + ' · 第 ' + (idx+1) + ' 页';
  $('#zImg').src = pageImages[idx];
  $('#zoomView').classList.add('on');
  try{ // 换一张高清的
    const page = await pdfDoc.getPage(idx + 1);
    const vp0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 1500 / vp0.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    if ($('#zoomView').classList.contains('on')) $('#zImg').src = canvas.toDataURL('image/jpeg', 0.85);
  }catch(e){}
};
$('#zBack').onclick = () => $('#zoomView').classList.remove('on');

function closeReader(){
  readerToken++;
  $('#zoomView').classList.remove('on');
  $('#reader').classList.remove('on');
  document.body.style.overflow = '';
  if (pageFlip){ try{ pageFlip.destroy(); }catch(e){} pageFlip = null; }
  $('#rStage').innerHTML = '';
  $('#rThumbs').innerHTML = '';
}
$('#rBack').onclick = closeReader;
$('#rDownload').onclick = () => downloadFile(curBook);
document.addEventListener('keydown', e => {
  if (!$('#reader').classList.contains('on')) return;
  if (e.key === 'Escape'){ $('#zoomView').classList.remove('on'); closeReader(); closeSheet(); }
  if (pageFlip && e.key === 'ArrowRight') pageFlip.flipNext('bottom');
  if (pageFlip && e.key === 'ArrowLeft') pageFlip.flipPrev('bottom');
});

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
