// Giriş salamlaması: toxunanda və ya düymə basanda dərhal keçir, sonra DOM-dan silinir
(function () {
  var el = document.querySelector('.splash');
  if (!el) return;
  if (!document.documentElement.classList.contains('splash-on')) { el.remove(); return; }
  function done() { el.remove(); document.documentElement.classList.remove('splash-on', 'splash-hide'); }
  function skip() { document.documentElement.classList.add('splash-hide'); setTimeout(done, 320); }
  el.addEventListener('click', skip);
  document.addEventListener('keydown', function k() { skip(); document.removeEventListener('keydown', k); });
  setTimeout(done, 2700);
})();

// Mobil menyu
(function () {
  var btn = document.querySelector('.menu-btn');
  var nav = document.getElementById('nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // Əlaqə forması: mesajı WhatsApp-da hazır açır
  var form = document.getElementById('wa-form');
  if (form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = form.elements;
      var lines = [form.dataset.hello];
      [['name', '👤'], ['product', '📦'], ['qty', '#'], ['msg', '✎']].forEach(function (p) {
        var v = (f[p[0]].value || '').trim();
        if (v) lines.push(p[1] + ' ' + v);
      });
      window.open('https://wa.me/' + form.dataset.wa + '?text=' + encodeURIComponent(lines.join('\n')), '_blank', 'noopener');
    });
  }
})();

// AI Aqronom çatı
(function () {
  var panel = document.getElementById('ai-panel');
  var openBtn = document.querySelector('.ai-btn');
  if (!panel || !openBtn) return;
  var t = {};
  try { t = JSON.parse(panel.dataset.i18n || '{}'); } catch (e) {}
  var log = panel.querySelector('.ai-log');
  var form = panel.querySelector('.ai-form');
  var input = form.querySelector('textarea');
  var sendBtn = form.querySelector('.ai-send');
  var KEY = 'aqronom-chat-' + (t.lang || 'az');
  var history = [];
  var busy = false;

  try { history = JSON.parse(sessionStorage.getItem(KEY) || '[]') || []; } catch (e) { history = []; }
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(history.slice(-30))); } catch (e) {} }

  function esc(s) {
    return s.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function format(text) {
    var h = esc(text);
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '$1');
    h = h.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    h = h.replace(/(^|[\s(])(\/(?:mehsullar|en\/products|ru\/produkty|aqro-bilik|en\/knowledge|ru\/agro-znaniya)\/[a-z0-9-]+\/?)/g, '$1<a href="$2">$2</a>');
    h = h.replace(/^\s*[-•]\s+/gm, '• ');
    return h.replace(/\n/g, '<br>');
  }
  function bubble(role, html, cls) {
    var div = document.createElement('div');
    div.className = 'ai-msg ai-' + role + (cls ? ' ' + cls : '');
    div.innerHTML = html;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }
  function render() {
    log.innerHTML = '';
    bubble('assistant', format(t.ai_hello || ''));
    history.forEach(function (m) { bubble(m.role, format(m.content)); });
  }
  function setOpen(open) {
    panel.hidden = !open;
    openBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.classList.toggle('ai-open', open);
    if (open) { if (!log.childElementCount) render(); setTimeout(function () { input.focus(); }, 50); }
    else openBtn.focus();
  }
  function grow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; }

  openBtn.addEventListener('click', function () { setOpen(panel.hidden); });
  panel.querySelector('.ai-close').addEventListener('click', function () { setOpen(false); });
  panel.querySelector('.ai-new').addEventListener('click', function () { if (busy) return; history = []; save(); render(); input.focus(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !panel.hidden) setOpen(false); });
  input.addEventListener('input', grow);
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit')); }
  });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var q = input.value.trim();
    if (!q || busy) return;
    busy = true; sendBtn.disabled = true;
    history.push({ role: 'user', content: q });
    save();
    bubble('user', format(q));
    input.value = ''; grow();
    var wait = bubble('assistant', esc(t.ai_thinking || '…'), 'ai-wait');
    fetch('/api/aqronom', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: history.slice(-12), lang: t.lang })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, data: d }; });
    }).then(function (res) {
      wait.remove();
      if (res.status === 200 && res.data.reply) {
        history.push({ role: 'assistant', content: res.data.reply });
        save();
        bubble('assistant', format(res.data.reply));
      } else {
        history.pop(); save();
        var msg = res.status === 429 ? t.ai_limit : res.status === 503 ? t.ai_off : t.ai_err;
        bubble('assistant', esc(msg || '') + (t.wa ? ' <a href="' + esc(t.wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : ''), 'ai-error');
      }
    }).catch(function () {
      wait.remove();
      history.pop(); save();
      bubble('assistant', esc(t.ai_err || '') + (t.wa ? ' <a href="' + esc(t.wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : ''), 'ai-error');
    }).then(function () { busy = false; sendBtn.disabled = false; input.focus(); });
  });
})();
