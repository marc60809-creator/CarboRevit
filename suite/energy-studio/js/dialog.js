// In-app message / confirmation dialogs.
// Native alert()/confirm() are blocked in embedded browsers (the call returns at once, so actions silently did
// nothing) and freeze the page elsewhere. Every alert() in the app is routed here; confirmations use `await ask()`.
// Text is plain English: the i18n observer makes it bilingual like the rest of the interface.
let host = null;
const hostEl = () => {
  if (!host) { host = document.createElement('div'); host.id = 'appDialogs'; }
  if (!host.isConnected) document.body.appendChild(host);
  return host;
};

function open(msg, { title, buttons, kind }) {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'appdlg-backdrop';
    d.innerHTML = `<div class="appdlg ${kind}" role="alertdialog" aria-modal="true"><div class="appdlg-title"></div><div class="appdlg-msg"></div><div class="appdlg-btns"></div></div>`;
    d.querySelector('.appdlg-title').textContent = title;
    d.querySelector('.appdlg-msg').textContent = String(msg);
    const bx = d.querySelector('.appdlg-btns');
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(buttons.length > 1 ? false : true); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(true); }
      else e.stopPropagation(); // keep tool shortcuts (Space, L, R, ...) from firing behind the dialog
    };
    const close = (v) => { d.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    buttons.forEach(([label, v], i) => {
      const b = document.createElement('button');
      b.className = 'btn' + (i === buttons.length - 1 ? ' primary' : '');
      b.textContent = label;
      b.onclick = () => close(v);
      bx.appendChild(b);
    });
    document.addEventListener('keydown', onKey, true);
    hostEl().appendChild(d);
    bx.lastChild.focus();
  });
}

export const showMessage = (msg, { title = 'Notice', kind = 'info' } = {}) => open(msg, { title, kind, buttons: [['Close', true]] });
export const ask = (msg, { title = 'Please confirm', ok = 'Continue', cancel = 'Cancel', kind = 'warn' } = {}) =>
  open(msg, { title, kind, buttons: [[cancel, false], [ok, true]] });

window.alert = (m) => { showMessage(m); };
