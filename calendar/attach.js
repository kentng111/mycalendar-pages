/* 予定への画像の添付（編集画面の「画像」欄・拡大表示・見せる相手の設定）
 * index.html の call / esc / dialog / state などを使う。サーバー側は uploadImage / getImage / shareImage / setShareTo */
const Attach = (() => {
  const MAX = 25, LONG = 2000, QUALITY = 0.85;
  const cache = {}; // fileId + 大きさ → Promise<{ url, shared } | null>

  // 古いサーバー（画像に未対応）では欄を出さない。添付の一覧が分からない予定も、上書きで消さないよう編集させない
  const supported = () => typeof state.info.shareTo === 'string';

  function fetchImage(id, thumb){
    const k = id + (thumb ? ':s' : ':l');
    if (!cache[k]){
      cache[k] = call('getImage', id, !!thumb).then(r => r && { url: `data:${r.mimeType};base64,${r.data}`, shared: !!r.shared });
      cache[k].catch(() => { delete cache[k]; }); // 失敗は覚えない（次に開いたとき読み直す）
    }
    return cache[k];
  }
  const forget = id => { delete cache[id + ':s']; delete cache[id + ':l']; };

  // 縮小して JPEG にする（iPhone の HEIC も、撮影場所などの情報もここで消える）
  function shrink(file){
    return new Promise((resolve, reject) => {
      const src = URL.createObjectURL(file), im = new Image();
      im.onerror = () => { URL.revokeObjectURL(src); reject(new Error(`「${file.name || '画像'}」は読み込めない形式です`)); };
      im.onload = () => {
        const k = Math.min(1, LONG / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(src);
        resolve(c.toDataURL('image/jpeg', QUALITY));
      };
      im.src = src;
    });
  }

  /** 拡大表示。url がなければサーバーから読み込む */
  function openViewer(it){
    const el = document.createElement('div');
    el.className = 'lightbox';
    el.innerHTML = `<div class="lb-msg">読み込み中…</div><div class="lb-bar">${it.fileUrl ? `<a href="${esc(it.fileUrl)}" target="_blank" rel="noopener noreferrer">Googleドライブで開く</a>` : ''}<button type="button" aria-label="閉じる">×</button></div>`;
    const key = e => { e.stopPropagation(); if (e.key === 'Escape'){ e.preventDefault(); close(); } };
    const close = () => { document.removeEventListener('keydown', key, true); el.remove(); };
    document.addEventListener('keydown', key, true);
    el.onclick = e => { e.stopPropagation(); if (!e.target.closest('a')) close(); };
    document.body.appendChild(el);
    const show = url => { const im = new Image(); im.alt = it.title || ''; im.src = url; el.querySelector('.lb-msg').replaceWith(im); };
    if (it.data) show(it.data);
    else fetchImage(it.fileId, false).then(r => { if (r) show(r.url); else el.querySelector('.lb-msg').textContent = 'この画面では表示できません'; })
      .catch(err => { el.querySelector('.lb-msg').textContent = '読み込めませんでした：' + (err.message || err); });
  }

  /** 画像を見せる相手（1人）の登録・変更・解除 */
  async function editShareTo(){
    const cur = state.info.shareTo;
    let mail = '';
    if (cur){
      const v = await uiChoose(`画像を見せる相手：${cur}\n変更・解除しても、すでに見せている画像はそのままです。`, [['edit', '相手を変更する'], ['clear', '解除する']]);
      if (!v) return false;
      if (v === 'edit'){ mail = await uiPrompt('相手のGoogleアカウントのメールアドレス', cur); if (!mail) return false; }
    } else {
      mail = await uiPrompt('画像を見せる相手のGoogleアカウントのメールアドレス（1人だけ）を入れてください。\n画像ごとに「見せる」を選んだときだけ、この人が見られます。');
      if (!mail) return false;
    }
    try{ state.info.shareTo = await call('setShareTo', mail); saveBoot(); return true; }
    catch(err){ if (!err.auth) uiAlert(err.message || String(err)); return false; }
  }

  /** 設定画面の1行 */
  function renderSetting(box){
    if (!supported()){ box.innerHTML = ''; return; }
    box.innerHTML = `<div class="hint" style="margin:10px 0 4px">予定の画像を見せる相手（画像ごとに選んだものだけ）</div>
      <div class="rule-row"><span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(state.info.shareTo || '未設定')}</span><button type="button" class="btn">${state.info.shareTo ? '変更' : '設定'}</button></div>`;
    box.querySelector('button').onclick = async () => { if (await editShareTo()) renderSetting(box); };
  }

  /**
   * 編集画面の「画像」欄。戻り値：
   *   save(onProgress) … 新しい画像を保存し、共有の変更も反映。添付が変わったときだけ一覧を返す（変わらなければ null）
   */
  function setup(box, modal, ev, isNew, ro){
    const known = isNew || Array.isArray(ev.attachments);
    const canEdit = !ro && supported() && known;
    const orig = isNew ? [] : (ev.attachments || []);
    // share … 画面で選んだ状態、shared … 今のドライブの状態（読み込めるまで undefined）
    const items = (ev.attachments || []).map(a => Object.assign({}, a));
    let loading = 0;
    modal.onpaste = null;
    if (!canEdit && !items.length){ box.remove(); return { save: async () => null }; }

    const isImg = it => it.data || (it.fileId && /^image\//.test(it.mimeType || '') && !it.unreadable);
    function draw(){
      if (!box.isConnected) return;
      box.innerHTML = `<div class="sec-t">画像</div>
        <div class="imgs">${items.map((it, i) => isImg(it) ? `
          <div class="im" data-i="${i}">
            <button type="button" class="im-v" data-act="view" title="${esc(it.title || '')}">${it.data || it.thumb ? `<img src="${it.data || it.thumb}" alt="${esc(it.title || '画像')}">` : `<span class="hint">${it.failed ? '読み込めません' : '読み込み中…'}</span>`}</button>
            ${canEdit ? `<button type="button" class="im-x" data-act="del" aria-label="予定から外す" title="予定から外す">×</button>
            ${it.data || it.thumb ? `<button type="button" class="im-s ${it.share ? 'on' : ''}" data-act="share" aria-pressed="${!!it.share}">${it.share ? '相手も見られる' : '自分だけ'}</button>` : ''}` : ''}
          </div>` : `
          <div class="im-f" data-i="${i}"><a href="${esc(/^https:/.test(it.fileUrl) ? it.fileUrl : '#')}" target="_blank" rel="noopener noreferrer">📎 ${esc(it.title || '添付ファイル')}</a>
            ${canEdit ? '<button type="button" class="x" data-act="del" aria-label="予定から外す" title="予定から外す">×</button>' : ''}</div>`).join('')}</div>
        ${canEdit ? `<label class="small-btn im-add">${loading ? '読み込み中…' : '＋ 画像を追加'}<input type="file" accept="image/*" multiple></label>` : ''}`;
      const inp = box.querySelector('input[type=file]');
      if (inp) inp.onchange = () => add([...inp.files]);
    }

    async function add(files){
      if (!canEdit || !files.length) return;
      const room = MAX - items.length - loading;
      if (files.length > room) uiAlert(`画像は1つの予定に${MAX}件までです`);
      files = files.slice(0, Math.max(0, room));
      loading += files.length; draw();
      const errs = [];
      for (const f of files){ // 大きな写真を同時に開くとスマホのメモリが足りなくなるので、1枚ずつ
        try{ const data = await shrink(f); items.push({ title: f.name || '画像', data, share: false, shared: false }); }
        catch(err){ errs.push(err.message); }
        loading--; draw();
      }
      if (errs.length) uiAlert(errs.join('\n'));
    }

    box.onclick = async e => {
      e.stopPropagation(); // 描き直しで消えた要素のクリックが、下のカレンダーに伝わらないように
      const b = e.target.closest('[data-act]'); if (!b) return;
      const it = items[+b.closest('[data-i]').dataset.i];
      if (b.dataset.act === 'view') openViewer(it);
      else if (b.dataset.act === 'del'){ items.splice(items.indexOf(it), 1); draw(); }
      else {
        if (!it.share && !state.info.shareTo && !(await editShareTo() && state.info.shareTo)) return;
        it.share = !it.share; draw();
      }
    };
    if (canEdit) modal.onpaste = e => {
      const fs = [...((e.clipboardData && e.clipboardData.files) || [])].filter(f => /^image\//.test(f.type));
      if (fs.length){ e.preventDefault(); add(fs); }
    };

    draw();
    items.filter(isImg).forEach(it => fetchImage(it.fileId, true).then(r => {
      if (r) Object.assign(it, { thumb: r.url, share: r.shared, shared: r.shared }); else it.unreadable = true;
    }).catch(() => { it.failed = true; }).finally(draw));

    async function save(onProgress){
      if (loading) throw new Error('画像を読み込み中です。少し待ってからもう一度押してください');
      const news = items.filter(it => !it.fileId && it.data);
      let n = 0;
      for (const it of news){
        onProgress(`画像を保存中… ${++n}/${news.length}`);
        const [head, data] = it.data.split(',');
        // 保存できた分は印が付くので、途中で失敗して押し直しても二重に保存しない
        Object.assign(it, await call('uploadImage', { name: it.title, mimeType: head.slice(5, head.indexOf(';')), data }));
      }
      for (const it of items.filter(it => it.fileId && it.shared !== undefined && it.share !== it.shared)){
        onProgress('画像の共有を変更中…');
        await call('shareImage', it.fileId, it.share);
        it.shared = it.share; forget(it.fileId);
      }
      const list = items.map(({ fileId, fileUrl, title, mimeType }) => ({ fileId, fileUrl, title, mimeType }));
      return JSON.stringify(list.map(x => x.fileUrl)) === JSON.stringify(orig.map(x => x.fileUrl)) ? null : list;
    }
    return { save };
  }

  return { setup, renderSetting };
})();
