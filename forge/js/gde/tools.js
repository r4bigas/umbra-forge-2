// Ferramentas tab, ported from Guia do Exilado (src/app/pages/tools + core/tools.service.ts, MIT): side menu with
// Craft and Profit Calculator ("em breve", as in GdE), Alarmes (time picker, active alarms, stopwatch, saved alarms,
// sound), Diário (GdE's Notas: notes from templates with objectives and progress; named Diário so it is not mistaken
// for the build's Notas tab) and Trocas (ratio calculator + buy/sell journal with balance). Logic in tools-core.js.
// Alarms live at module level: the 250 ms ticker starts with the app (startAlarms, from main.js), keeps running while
// other tabs are open, and a finished alarm plays GdE's WebAudio chime and shows an Umbra toast wherever the user is.
// Dropped from GdE: Macros (sends keys to the game) and every "Mostrar no jogo" overlay (alarm window, pinned notes),
// which need the phase 2 native layer; the `overlay` setting and notes' `pinned` flag stay in the saved data for it.
import * as T from './tools-core.js';
import { load, save } from './store.js';
import { gi } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RING_MS = 12000;
const QUICK = [1, 5, 10, 15, 30];
const TABS = [
  ['craft', 'sliders', 'Craft'],
  ['profit', 'spark', 'Profit Calculator'],
  ['alarm', 'timer', 'Alarmes'],
  ['notes', 'book', 'Diário'],
  ['trades', 'swap', 'Trocas'],
];
const SOON = {
  craft: ['Craft', 'Ferramentas de craft: acompanhe os passos e as chances do seu craft.'],
  profit: ['Profit Calculator', 'Calculadora de lucro: some o valor do que você farmou e compare estratégias.'],
};

// Saved data (same keys as GdE: gde.tools.v1, gde.trades.v1) and view state survive tab switches.
const D = T.restore(load('tools.v1', null));
let trades = T.restoreTrades(load('trades.v1', []));
const S = {
  tab: 'alarm', min: 5, sec: 0, label: '', editing: null, draft: { label: '', min: 5, icon: 'timer' },
  noteSel: null, noteMenu: false, iconMenu: false, newTask: '', search: '',
  give: 0, get: 0, mGive: 0, mGet: 0, kind: 'sell', what: '', qty: 1, currency: 'Divine',
};
let root = null;
let toast = null;
let timer = null;
let ringTimer = null;
let audio = null;
let saveWarned = false;

function persist() {
  if (save('tools.v1', D) || saveWarned) return;
  saveWarned = true;
  toast?.('Não foi possível salvar (armazenamento do navegador indisponível).', false, true);
}
function persistTrades() {
  if (!save('trades.v1', trades) && !saveWarned) { saveWarned = true; toast?.('Não foi possível salvar (armazenamento do navegador indisponível).', false, true); }
}

// ---------------------------------------------------------------- sound (GdE beep: three short rising tones)
function beep() {
  if (!D.sound) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    const vol = Math.min(1, Math.max(0, D.volume));
    const start = audio.currentTime + 0.02;
    [659.25, 783.99, 987.77].forEach((f, i) => { // E5, G5, B5
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t0 = start + i * 0.18;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.35 * vol, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + 0.35);
    });
  } catch { /* no audio available */ }
}

const ringing = () => D.alarms.some((a) => a.state === 'ringing');
function startRinging() {
  beep();
  if (ringTimer) return;
  const began = Date.now();
  // repeats every 2 s for up to 12 s; then the alarm stays marked "Acabou!" until dismissed
  ringTimer = setInterval(() => {
    if (!ringing() || Date.now() - began > RING_MS) return stopRinging();
    beep();
  }, 2000);
}
function stopRinging() { clearInterval(ringTimer); ringTimer = null; }
const stopRingingIfNone = () => { if (!ringing()) stopRinging(); };

// ---------------------------------------------------------------- ticker (module level, independent of the view)
const visible = () => root?.isConnected && !root.hidden;

function loop() {
  const now = Date.now();
  if (!D.alarms.some((a) => a.state === 'running') && D.sw.since === null) return;
  const r = T.tick(D.alarms, now);
  if (r.due.length) {
    D.alarms = r.list;
    persist();
    startRinging();
    const names = r.due.map((a) => `“${a.label || T.clock(a.total)}”`).join(', ');
    toast?.(r.due.length > 1 ? `Alarmes ${names} acabaram!` : `Alarme ${names} acabou!`);
    if (visible()) paint();
  } else if (visible() && S.tab === 'alarm') live(now);
}

/** Starts the alarm clock once; alarms that ended while the app was closed ring now (as in GdE). */
export function startAlarms(toastFn) {
  toast ??= toastFn;
  if (timer) return;
  timer = setInterval(loop, 250);
  loop();
}

/** Updates only the running numbers, so typing and focus are never disturbed by the clock. */
function live(now) {
  for (const a of D.alarms) {
    const t = root.querySelector(`[data-left="${a.id}"]`);
    if (t && a.state === 'running') t.textContent = T.clock(T.leftOf(a, now));
    const b = root.querySelector(`[data-bar="${a.id}"]`);
    if (b) b.style.width = `${T.pctOf(a, now)}%`;
  }
  const sw = root.querySelector('[data-sw]');
  if (sw) sw.textContent = T.clock(T.swElapsed(D.sw, now), true);
}

// ---------------------------------------------------------------- Alarmes
const total = () => S.min * 60 + S.sec;
const face = () => `${String(S.min).padStart(2, '0')}:${String(S.sec).padStart(2, '0')}`;

function dialLive() {
  root.querySelector('[data-face]').textContent = face();
  root.querySelector('.tl-arc').setAttribute('stroke-dasharray', T.dash(total()));
  for (const c of root.querySelectorAll('[data-act="quick"]')) c.setAttribute('aria-pressed', String(total() === Number(c.dataset.v) * 60));
  for (const b of root.querySelectorAll('[data-act="start"], [data-act="save-cur"]')) b.disabled = total() < 1;
}

function alarmRow(a, now) {
  const ring = a.state === 'ringing';
  const btn = (act, ic, title) => `<button type="button" class="tl-ic" data-act="${act}" data-id="${a.id}" title="${title}" aria-label="${title}">${ic}</button>`;
  return `<div class="tl-alarm ${a.state}">
    <span class="tl-alabel">${esc(a.label || T.clock(a.total))}${a.state === 'paused' ? ' <small>· pausado</small>' : ''}</span>
    <div class="tl-amain"><strong data-left="${a.id}">${ring ? 'Acabou!' : T.clock(T.leftOf(a, now))}</strong>
      <div class="tl-aact">
        ${a.state === 'running' ? btn('pause', gi('pause', 18), 'Pausar') : a.state === 'paused' ? btn('resume', gi('play', 18), 'Continuar') : ''}
        ${btn('restart', gi('reset', 18), 'Reiniciar')}${btn('remove', gi('trash', 17), 'Remover')}
      </div></div>
    <div class="tl-bar"><i data-bar="${a.id}" style="width:${T.pctOf(a, now)}%"></i></div></div>`;
}

function alarmView() {
  const now = Date.now();
  const t = total();
  const ticks = Array.from({ length: 12 }, (_, i) => `<line x1="100" y1="10" x2="100" y2="17" transform="rotate(${i * 30} 100 100)"/>`).join('');
  const d = S.draft;
  const editor = S.editing ? `<div class="tl-editor">
      <input type="text" maxlength="40" placeholder="Nome (ex.: Pausa rápida)" aria-label="Nome do alarme salvo" data-in="d.label" value="${esc(d.label)}">
      <div class="tl-edrow"><label class="tl-mins"><input type="number" min="1" max="999" data-in="d.min" value="${d.min}" aria-label="Minutos"> <span>min</span></label>
        <div class="tl-icons" role="group" aria-label="Ícone">${T.PRESET_ICONS.map((i) => `<button type="button" class="tl-ic" data-act="d-icon" data-v="${i}" aria-pressed="${d.icon === i}" aria-label="${i}">${gi(i, 18)}</button>`).join('')}</div></div>
      <div class="tl-actions"><button type="button" class="btn sm primary" data-act="preset-save">Salvar</button><button type="button" class="btn sm ghost" data-act="preset-cancel">Cancelar</button></div>
    </div>` : '';
  return `<div class="tl-al">
    <section class="tl-card tl-new">
      <h3>${gi('bell', 20, 1.8)} Novo alarme</h3>
      <div class="tl-newbody">
        <div class="tl-dial" data-wheel title="Role o mouse para ajustar os minutos">
          <svg viewBox="0 0 200 200" aria-hidden="true"><circle class="tl-track" cx="100" cy="100" r="82"/>
            <circle class="tl-arc" cx="100" cy="100" r="82" stroke-dasharray="${T.dash(t)}" transform="rotate(-90 100 100)"/><g class="tl-ticks">${ticks}</g></svg>
          <div class="tl-face"><b data-face>${face()}</b><span>Contagem</span></div>
        </div>
        <div class="tl-ctl">
          <div class="chips" role="group" aria-label="Tempos rápidos">${QUICK.map((q) => `<button type="button" class="chip" data-act="quick" data-v="${q}" aria-pressed="${t === q * 60}">${q}m</button>`).join('')}</div>
          <div class="tl-steppers">
            <div class="tl-stepper"><button type="button" data-act="min" data-v="-1" aria-label="Menos 1 minuto">${gi('chevronLeft', 16)}</button>
              <input type="number" min="0" max="999" data-in="min" value="${S.min}" aria-label="Minutos"><button type="button" data-act="min" data-v="1" aria-label="Mais 1 minuto">${gi('chevronRight', 16)}</button><span>min</span></div>
            <div class="tl-stepper"><button type="button" data-act="sec" data-v="-5" aria-label="Menos 5 segundos">${gi('chevronLeft', 16)}</button>
              <input type="number" min="0" max="59" data-in="sec" value="${S.sec}" aria-label="Segundos"><button type="button" data-act="sec" data-v="5" aria-label="Mais 5 segundos">${gi('chevronRight', 16)}</button><span>seg</span></div>
          </div>
          <input type="text" maxlength="40" placeholder="Nome (opcional), ex.: Pizza" aria-label="Nome do alarme" data-in="label" value="${esc(S.label)}">
          <div class="tl-actions">
            <button type="button" class="btn primary" data-act="start" ${t < 1 ? 'disabled' : ''}>${gi('play', 17)} Iniciar alarme</button>
            <button type="button" class="btn" data-act="save-cur" title="Guardar este tempo e nome em Meus alarmes" ${t < 1 ? 'disabled' : ''}>Salvar</button>
          </div>
        </div>
      </div>
    </section>

    <section class="tl-card tl-active">
      <header class="tl-head"><h3>${gi('hourglass', 20, 1.8)} Alarmes ativos</h3>
        ${ringing() ? '<button type="button" class="btn sm primary" data-act="silence">Silenciar</button>' : `<span class="tl-count">${D.alarms.length}</span>`}</header>
      ${D.alarms.length ? D.alarms.map((a) => alarmRow(a, now)).join('') : '<p class="tl-muted">Nenhum alarme ativo.</p>'}
      <div class="tl-sw">${gi('timer', 18, 1.8)}<span>Cronômetro</span><strong data-sw>${T.clock(T.swElapsed(D.sw, now), true)}</strong>
        <button type="button" class="btn sm primary" data-act="sw">${D.sw.since !== null ? `${gi('pause', 14)} Pausar` : `${gi('play', 14)} Iniciar`}</button>
        <button type="button" class="btn sm" data-act="sw-reset">${gi('reset', 14)} Zerar</button></div>
    </section>

    <section class="tl-card tl-presets">
      <header class="tl-head"><h3>${gi('bookmark', 20, 1.8)} Meus alarmes</h3><button type="button" class="tl-link" data-act="preset-new">+ Novo</button></header>
      ${editor}
      <div class="tl-pgrid">${D.presets.length ? D.presets.map((p) => `<div class="tl-preset">
          <span class="tl-pic">${gi(p.icon, 22, 1.6)}</span><span class="tl-pname">${esc(p.label)}</span><span class="tl-ptime">${T.short(p.secs)}</span>
          <button type="button" class="tl-ic" data-act="preset-edit" data-id="${p.id}" title="Editar" aria-label="Editar ${esc(p.label)}">${gi('edit', 16)}</button>
          <button type="button" class="tl-ic" data-act="preset-del" data-id="${p.id}" title="Remover" aria-label="Remover ${esc(p.label)}">${gi('trash', 16)}</button>
          <button type="button" class="tl-play" data-act="preset-start" data-id="${p.id}" title="Iniciar alarme" aria-label="Iniciar ${esc(p.label)}">${gi('play', 15, 2.2)}</button>
        </div>`).join('') : '<p class="tl-muted">Nenhum alarme salvo. Use Salvar para guardar o tempo e o nome atuais.</p>'}</div>
    </section>
  </div>
  <footer class="tl-bottom">
    <label class="tl-check"><input type="checkbox" data-in="sound" ${D.sound ? 'checked' : ''}> Som</label>
    <input type="range" min="0.1" max="1" step="0.05" data-in="volume" value="${D.volume}" aria-label="Volume" ${D.sound ? '' : 'disabled'}>
    <span class="tl-pct" data-vol>${(D.volume * 100).toFixed(0)}%</span>
    <button type="button" class="btn sm" data-act="test" ${D.sound ? '' : 'disabled'}>Testar</button>
  </footer>`;
}

// ---------------------------------------------------------------- Diário (GdE Notas)
const note = () => D.notes.find((n) => n.id === S.noteSel) ?? D.notes[0] ?? null;
const tplButtons = (cls, size) => T.NOTE_TEMPLATES.map((t) => `<button type="button" class="${cls}" data-act="note-new" data-v="${t.id}">${gi(t.icon, size, 1.6)}<span>${esc(t.title || 'Nota em branco')}</span></button>`).join('');

function notesView() {
  const n = note();
  const list = T.searchNotes(D.notes, S.search);
  const side = `<aside class="tl-nside">
      <div class="tl-newnote"><button type="button" class="btn" data-act="note-menu" aria-expanded="${S.noteMenu}">${gi('plus', 17)} Nova nota</button>
        ${S.noteMenu ? `<div class="tl-menu">${tplButtons('', 20)}</div>` : ''}</div>
      <input type="search" placeholder="Buscar..." aria-label="Buscar notas" data-in="search" value="${esc(S.search)}">
      ${list.length ? `<span class="tl-sec">Minhas notas</span>${list.map((x) => `<button type="button" class="tl-nrow" data-act="note-sel" data-id="${x.id}" aria-pressed="${n?.id === x.id}">${gi(x.icon || 'edit', 19, 1.6)}<span data-ntitle="${x.id}">${esc(T.noteTitle(x) || 'Sem título')}</span></button>`).join('')}` : ''}
      ${D.notes.length ? '' : '<p class="tl-muted">Nenhuma nota ainda.</p>'}
    </aside>`;
  if (!n) {
    return `<div class="tl-diary">${side}<section class="tl-nedit tl-nempty"><h3>Comece com um modelo</h3><p class="tl-muted">Crie ou escolha uma nota.</p>
      <div class="tl-tpls">${tplButtons('tl-tpl', 24)}</div></section></div>`;
  }
  const tasks = n.tasks ?? [];
  return `<div class="tl-diary">${side}<section class="tl-nedit">
    <div class="tl-etop"><div class="tl-ipick"><button type="button" class="tl-bigic" data-act="icon-menu" aria-expanded="${S.iconMenu}" title="Trocar o ícone" aria-label="Trocar o ícone">${gi(n.icon || 'edit', 26, 1.6)}</button>
        ${S.iconMenu ? `<div class="tl-imenu">${T.NOTE_ICONS.map((i) => `<button type="button" class="tl-ic" data-act="note-icon" data-v="${i}" aria-pressed="${(n.icon || 'edit') === i}" aria-label="${i}">${gi(i, 19)}</button>`).join('')}</div>` : ''}</div>
      <button type="button" class="tl-ic tl-del" data-act="note-del" title="Remover nota" aria-label="Remover nota">${gi('trash', 18)}</button></div>
    <input class="tl-title" type="text" maxlength="60" placeholder="Título" aria-label="Título" data-note="title" value="${esc(n.title)}">
    <textarea class="tl-area" rows="3" placeholder="Descrição: ideias, builds, anotações da liga..." aria-label="Descrição" data-note="text">${esc(n.text)}</textarea>
    <div class="tl-ghead"><b>Objetivos</b><span>${T.doneOf(n)}/${tasks.length}</span></div>
    <div class="tl-bar"><i style="width:${T.notePct(n)}%"></i></div>
    <ul class="tl-tasks">${tasks.map((t) => `<li class="${t.done ? 'done' : ''}">
        <button type="button" class="tl-chk" data-act="task-toggle" data-id="${t.id}" aria-pressed="${t.done}" aria-label="${esc(t.text)}">${t.done ? gi('check', 15, 2.6) : ''}</button>
        <span>${esc(t.text)}</span><button type="button" class="tl-x" data-act="task-del" data-id="${t.id}" title="Remover" aria-label="Remover ${esc(t.text)}">×</button></li>`).join('')}</ul>
    <div class="tl-add"><input type="text" maxlength="120" placeholder="Adicionar tarefa..." aria-label="Nova tarefa" data-in="newTask" value="${esc(S.newTask)}">
      <button type="button" class="tl-ic" data-act="task-add" aria-label="Adicionar tarefa">${gi('plus', 18)}</button></div>
    <footer class="tl-foot">${gi('check', 15, 2.2)} Salvo automaticamente, só neste computador</footer>
  </section></div>`;
}

// ---------------------------------------------------------------- Trocas
function calcOut() {
  const r = T.ratio(S.give, S.get);
  const d = T.diff(S.give, S.get, S.mGive, S.mGet);
  return `<div class="tl-out"><div><b>${r.perOne}</b><span>recebo por 1 que dou</span></div><div><b>${r.inverse}</b><span>dou por 1 que recebo</span></div></div>
    ${d === null ? '' : `<p class="tl-diff ${d >= 0 ? 'good' : 'bad'}">${d >= 0 ? 'Sua oferta é melhor que a referência em' : 'Sua oferta é pior que a referência em'} ${Math.abs(d)}%</p>`}`;
}

function tradesView() {
  const num = (k, label) => `<label>${label}<input type="number" min="0" step="any" data-in="${k}" value="${S[k] || ''}" placeholder="0"></label>`;
  const bal = T.balance(trades);
  const date = (ts) => new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `<div class="tl-trades">
    <section class="tl-card"><h3>Calculadora de razão</h3>
      <p class="tl-muted">Compare a sua oferta com o preço de referência (por exemplo, o do poe.ninja ou do Exchange).</p>
      <div class="tl-rgrid">
        <div class="tl-pair">${num('give', 'Eu dou')}<span aria-hidden="true">→</span>${num('get', 'Eu recebo')}</div>
        <div class="tl-pair">${num('mGive', 'Referência: dou')}<span aria-hidden="true">→</span>${num('mGet', 'Referência: recebo')}</div>
        <div class="tl-calc" data-calc aria-live="polite">${calcOut()}</div>
      </div>
    </section>
    <section class="tl-card">
      <header class="tl-head"><h3>Diário de trocas</h3>${trades.length ? '<button type="button" class="tl-link" data-act="trades-clear">Apagar diário</button>' : ''}</header>
      <div class="tl-form">
        <select data-in="kind" aria-label="Tipo">${[['sell', 'Vendi'], ['buy', 'Comprei']].map(([v, l]) => `<option value="${v}" ${S.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="text" maxlength="60" placeholder="O quê (ex.: Mageblood)" aria-label="O quê" data-in="what" value="${esc(S.what)}">
        <input type="number" min="0" step="any" aria-label="Quantidade" data-in="qty" value="${S.qty}">
        <select data-in="currency" aria-label="Moeda">${T.CURRENCIES.map((c) => `<option value="${c}" ${S.currency === c ? 'selected' : ''}>${T.CURRENCY_NAME[c]}</option>`).join('')}</select>
        <button type="button" class="btn sm primary" data-act="trade-add">${gi('plus', 16)} Anotar</button>
      </div>
      ${bal.length ? `<div class="tl-balance"><span class="tl-muted">Saldo</span>${bal.map((b) => `<b class="${b.v >= 0 ? 'good' : 'bad'}">${b.v > 0 ? '+' : ''}${b.v} ${esc(b.c)}</b>`).join('')}</div>` : ''}
      ${trades.length ? trades.map((t) => `<div class="tl-trade ${t.kind}"><span class="tl-muted">${date(t.at)}</span><span class="tl-k">${t.kind === 'sell' ? 'Vendi' : 'Comprei'}</span>
          <span class="tl-w">${esc(t.what || '—')}</span><b>${t.qty} ${esc(t.currency)}</b>
          <button type="button" class="tl-ic" data-act="trade-del" data-id="${t.id}" title="Remover" aria-label="Remover troca">${gi('trash', 16)}</button></div>`).join('')
        : '<p class="tl-muted">Nenhuma troca anotada. Anote à mão as suas compras e vendas para acompanhar o saldo.</p>'}
    </section></div>`;
}

// ---------------------------------------------------------------- Craft / Profit (coming soon in GdE too)
const soonView = (k) => `<div class="tl-soon"><span class="eyebrow">Em breve</span><h3>${SOON[k][0]}</h3><p>${SOON[k][1]}</p>
  <div class="tl-soonbox">${gi(k === 'craft' ? 'sliders' : 'spark', 40, 1.3)}<b>Em desenvolvimento</b><span>Esta aba está reservada para uma função que vem nas próximas versões.</span></div></div>`;

// ---------------------------------------------------------------- shell
function paint() {
  if (!root) return;
  // keep focus, caret and scroll across re-renders (the whole view is rebuilt from state)
  const a = document.activeElement;
  const key = root.contains(a) ? (a.dataset.in ? `[data-in="${a.dataset.in}"]` : a.dataset.note ? `[data-note="${a.dataset.note}"]`
    : a.dataset.act ? `[data-act="${a.dataset.act}"]${a.dataset.id ? `[data-id="${a.dataset.id}"]` : ''}${a.dataset.v ? `[data-v="${a.dataset.v}"]` : ''}` : null) : null;
  let caret = null;
  try { caret = key && a.selectionStart !== null ? [a.selectionStart, a.selectionEnd] : null; } catch { /* number inputs have no caret */ }
  const top = root.scrollTop;
  const nAct = D.alarms.length;
  root.innerHTML = `<div class="ev-head"><div><span class="eyebrow">Alarmes, diário e trocas</span><h2>Ferramentas</h2></div></div>
    <div class="tl">
      <nav class="tl-side" aria-label="Ferramentas">${TABS.map(([k, ic, label]) => `<button type="button" data-act="tab" data-v="${k}" aria-pressed="${S.tab === k}">${gi(ic, 18)}<span>${label}</span>${k === 'alarm' && nAct ? `<small>${nAct}</small>` : SOON[k] ? '<small>em breve</small>' : ''}</button>`).join('')}</nav>
      <div class="tl-body">${S.tab === 'alarm' ? alarmView() : S.tab === 'notes' ? notesView() : S.tab === 'trades' ? tradesView() : soonView(S.tab)}</div>
    </div>`;
  root.scrollTop = top;
  const f = key && root.querySelector(key);
  if (f) {
    f.focus({ preventScroll: true });
    if (caret) try { f.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
  }
}

function addTask() {
  const n = note();
  if (!n || !S.newTask.trim()) return;
  D.notes = T.addTask(D.notes, n.id, S.newTask, Date.now());
  S.newTask = '';
  persist();
  paint();
}

function addTrade() {
  if (!(S.qty > 0)) return;
  trades = T.addTrade(trades, S, Date.now());
  S.what = '';
  persistTrades();
  paint();
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || !root.contains(b)) return;
  const { act, id, v } = b.dataset;
  const now = Date.now();
  const n = note();
  let dirty = true; // tools.v1 changed
  switch (act) {
    case 'tab': S.tab = v; S.noteMenu = S.iconMenu = false; dirty = false; break;
    case 'quick': S.min = Number(v); S.sec = 0; dirty = false; break;
    case 'min': S.min = T.clampMin(S.min + Number(v)); dirty = false; break;
    case 'sec': ({ min: S.min, sec: S.sec } = T.stepSec(S.min, S.sec, Number(v))); dirty = false; break;
    case 'start': D.alarms = T.addAlarm(D.alarms, total() * 1000, S.label, now); S.label = ''; break;
    case 'save-cur': D.presets = T.savePreset(D.presets, { label: S.label, secs: total(), icon: 'timer' }); break;
    case 'pause': D.alarms = T.pauseAlarm(D.alarms, id, now); break;
    case 'resume': D.alarms = T.resumeAlarm(D.alarms, id, now); break;
    case 'restart': D.alarms = T.restartAlarm(D.alarms, id, now); stopRingingIfNone(); break;
    case 'remove': D.alarms = T.removeAlarm(D.alarms, id); stopRingingIfNone(); break;
    case 'silence': D.alarms = T.dismissRinging(D.alarms); stopRingingIfNone(); break;
    case 'sw': D.sw = T.swToggle(D.sw, now); break;
    case 'sw-reset': D.sw = { acc: 0, since: null }; break;
    case 'preset-new': S.draft = { label: '', min: 5, icon: 'timer' }; S.editing = 'new'; dirty = false; break;
    case 'preset-edit': { const p = D.presets.find((x) => x.id === id); if (p) { S.draft = { label: p.label, min: Math.max(1, Math.round(p.secs / 60)), icon: p.icon }; S.editing = id; } dirty = false; break; }
    case 'preset-cancel': S.editing = null; dirty = false; break;
    case 'preset-save': D.presets = T.savePreset(D.presets, { id: S.editing !== 'new' ? S.editing : undefined, label: S.draft.label, secs: Math.max(1, S.draft.min) * 60, icon: S.draft.icon }); S.editing = null; break;
    case 'preset-del': D.presets = D.presets.filter((p) => p.id !== id); break;
    case 'preset-start': { const p = D.presets.find((x) => x.id === id); if (p) D.alarms = T.addAlarm(D.alarms, p.secs * 1000, p.label, now); break; }
    case 'd-icon': S.draft = { ...S.draft, icon: v }; dirty = false; break;
    case 'test': beep(); return;
    case 'note-menu': S.noteMenu = !S.noteMenu; dirty = false; break;
    case 'note-new': { const x = T.newNote(T.NOTE_TEMPLATES.find((t) => t.id === v), now); D.notes = [x, ...D.notes]; S.noteSel = x.id; S.noteMenu = false; S.search = ''; break; }
    case 'note-sel': S.noteSel = id; S.iconMenu = false; dirty = false; break;
    case 'icon-menu': S.iconMenu = !S.iconMenu; dirty = false; break;
    case 'note-icon': if (n) D.notes = T.updateNote(D.notes, n.id, { icon: v }, now); S.iconMenu = false; break;
    case 'note-del': if (n) { D.notes = D.notes.filter((x) => x.id !== n.id); if (S.noteSel === n.id) S.noteSel = null; } break;
    case 'task-toggle': if (n) D.notes = T.toggleTask(D.notes, n.id, id, now); break;
    case 'task-del': if (n) D.notes = T.removeTask(D.notes, n.id, id, now); break;
    case 'task-add': return addTask();
    case 'trade-add': return addTrade();
    case 'trade-del': trades = trades.filter((t) => t.id !== id); persistTrades(); dirty = false; break;
    case 'trades-clear': if (!confirm('Apagar todo o diário de trocas?')) return; trades = []; persistTrades(); dirty = false; break;
    default: return;
  }
  if (dirty) persist();
  paint();
  if (act === 'note-new') root.querySelector('.tl-title')?.focus();
}

function onInput(e) {
  const el = e.target;
  const k = el.dataset?.in;
  const nk = el.dataset?.note;
  if (nk) { // note title/text: saved as typed, only the list label follows (no repaint while writing)
    const n = note();
    if (!n) return;
    D.notes = T.updateNote(D.notes, n.id, { [nk]: el.value }, Date.now());
    persist();
    const row = root.querySelector(`[data-ntitle="${n.id}"]`);
    if (row) row.textContent = T.noteTitle(D.notes.find((x) => x.id === n.id)) || 'Sem título';
    return;
  }
  if (!k) return;
  const val = el.value;
  switch (k) {
    case 'min': S.min = T.clampMin(val); return dialLive();
    case 'sec': S.sec = T.clampSec(val); return dialLive();
    case 'd.label': S.draft = { ...S.draft, label: val }; return;
    case 'd.min': S.draft = { ...S.draft, min: Math.max(1, Math.floor(Number(val)) || 1) }; return;
    case 'sound': D.sound = el.checked; persist(); return paint();
    case 'volume': D.volume = Number(val); persist(); root.querySelector('[data-vol]').textContent = `${(D.volume * 100).toFixed(0)}%`; return;
    case 'search': S.search = val; return paint();
    case 'give': case 'get': case 'mGive': case 'mGet':
      S[k] = Number(val) || 0;
      root.querySelector('[data-calc]').innerHTML = calcOut();
      return;
    case 'qty': S.qty = Number(val) || 0; return;
    default: S[k] = val; // label, newTask, what, kind, currency
  }
}

function onKey(e) {
  if (e.key !== 'Enter') return;
  const k = e.target.dataset?.in;
  if (k === 'label' && total() >= 1) onClick({ target: root.querySelector('[data-act="start"]') });
  else if (k === 'newTask') addTask();
  else if (k === 'what' || k === 'qty') addTrade();
}

function onWheel(e) {
  if (!e.target.closest?.('[data-wheel]')) return;
  e.preventDefault();
  S.min = T.clampMin(S.min + (e.deltaY < 0 ? 1 : -1));
  root.querySelector('[data-in="min"]').value = S.min;
  dialLive();
}

export function renderTools(el, c) {
  root = el;
  startAlarms(c.toast);
  el.onclick = onClick;
  el.oninput = onInput;
  el.onkeydown = onKey;
  el.onwheel = onWheel;
  paint();
}
