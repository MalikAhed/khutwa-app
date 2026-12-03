import {escapeHtml as esc} from '../lib/dom.js';
import {date} from './student-dashboard-view.js';

const endpoint = '/api/owner/payment-agent-keys';

export function mountPaymentAgentAccess(panel, request) {
  const form = panel.querySelector('form');
  const status = panel.querySelector('[role=status]');
  const list = panel.querySelector('ul');
  const secret = panel.querySelector('[data-agent-secret]');
  const token = secret.querySelector('input');
  let generation = 0, saving = false;

  function forgetSecret() {
    token.value = '';
    secret.hidden = true;
  }
  async function refresh() {
    const current = ++generation;
    try {
      const {keys} = await request(endpoint);
      if (!panel.open || current !== generation) return;
      list.innerHTML = keys.map(key => {
        const expired = new Date(key.expiresAt).getTime() <= Date.now();
        const state = key.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Expires';
        const revoke = key.revokedAt || expired ? '' : ` <button class="button button-outline" type="button" data-revoke="${esc(key.id)}" aria-label="Revoke ${esc(key.label)}">Revoke</button>`;
        return `<li><strong>${esc(key.label)}</strong> · ${state} ${date(key.revokedAt || key.expiresAt)}${revoke}</li>`;
      }).join('');
      status.textContent = keys.length ? '' : 'No payment agent keys.';
    } catch (error) {
      if (panel.open && current === generation) status.textContent = error.message;
    }
  }
  function clear() {
    generation++;
    forgetSecret();
    list.replaceChildren();
    status.textContent = '';
  }
  panel.addEventListener('toggle', () => {
    if (panel.open) void refresh();
    else clear();
  });
  async function mutate(id) {
    if (saving) return;
    saving = true;
    const current = ++generation;
    const create = form.querySelector('button');
    create.disabled = true;
    forgetSecret();
    status.textContent = id ? 'Revoking key…' : 'Creating key…';
    try {
      if (id) await request(endpoint + '/' + encodeURIComponent(id), {method:'DELETE'});
      else {
        const result = await request(endpoint, {body:{label:form.elements.label.value.trim()}});
        if (panel.open && current === generation) {
          form.reset();
          token.value = result.token;
          secret.hidden = false;
          token.focus();
          token.select();
        }
      }
      if (panel.open) await refresh();
    } catch (error) {
      if (panel.open && current === generation) status.textContent = error.message;
    } finally {saving = false;create.disabled = false;}
  }
  form.addEventListener('submit', event => {event.preventDefault();void mutate();});
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.hasAttribute('data-dismiss-secret')) {forgetSecret();form.elements.label.focus();}
    if (button?.dataset.revoke) void mutate(button.dataset.revoke);
  });
  return {close() {panel.open = false;clear();}};
}
