// Test overlay (Configurações → Integração com o jogo → "Testar overlay"): shows a short text over the game with a
// drag handle and a close button, to check the window, the click-through and the saved position.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function mount(root, { t, native }) {
  const draw = (text) => {
    root.innerHTML = `<div class="ov-card ov-probe">
      <div class="ov-head"><span class="ov-grip" data-drag data-hit title="${esc(t('nat.ov.drag'))}"></span><span>Umbra Forge 2</span>
        <button type="button" class="ov-x" data-hit aria-label="${esc(t('common.close'))}">×</button></div>
      <p>${esc(text || t('nat.ov.probe'))}</p></div>`;
    root.querySelector('.ov-x').onclick = () => native.call('overlay_show', { kind: 'probe', show: false });
  };
  draw('');
  return { update: (p) => draw(p?.text) };
}
