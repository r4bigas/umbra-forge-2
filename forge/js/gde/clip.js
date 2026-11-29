// Clipboard for the Exilado tabs: navigator.clipboard, else the legacy copy command (some webviews deny the
// permission). Must run inside the click handler. toast(msg, ok, err) reports a failure.
export async function copyText(text, toast) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* not supported */ }
    t.remove();
    if (!ok) toast?.('Não foi possível copiar para a área de transferência.', false, true);
    return ok;
  }
}
