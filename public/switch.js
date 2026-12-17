// Composant vanilla sans état persistant : les appelants gardent la responsabilité des API.
let switchSequence = 0;

export function createSwitch({
  label, name = label, description = '', descriptionId, id = `ui-switch-${++switchSequence}`,
  confirmedOnly = false, disabled = false, checked = false, describedBy = '',
}) {
  const element = document.createElement('label');
  element.className = 'ui-switch';
  element.setAttribute('for', id);
  const text = document.createElement('span');
  text.className = 'ui-switch-label';
  const title = document.createElement('strong');
  title.appendChild(document.createTextNode(label));
  text.appendChild(title);
  if (description) {
    const detail = document.createElement('span');
    detail.className = 'ui-switch-description muted';
    if (descriptionId) detail.setAttribute('id', descriptionId);
    detail.appendChild(document.createTextNode(description));
    text.appendChild(detail);
  }
  const control = document.createElement(confirmedOnly ? 'button' : 'input');
  control.className = 'ui-switch-control';
  control.setAttribute('id', id);
  control.setAttribute('type', confirmedOnly ? 'button' : 'checkbox');
  control.setAttribute('aria-label', name);
  const descriptions = [descriptionId, describedBy].filter(Boolean).join(' ');
  if (descriptions) control.setAttribute('aria-describedby', descriptions);
  control.disabled = disabled;
  function setState(value) {
    if (confirmedOnly) {
      if (typeof value === 'boolean') {
        control.setAttribute('role', 'switch');
        control.setAttribute('aria-checked', String(value));
      } else {
        control.removeAttribute('role');
        control.removeAttribute('aria-checked');
      }
    } else {
      control.setAttribute('role', 'switch');
      control.checked = value === true;
    }
    control.setAttribute('data-state', typeof value === 'boolean' ? value ? 'on' : 'off' : 'unknown');
  }
  setState(checked);
  element.appendChild(text);
  element.appendChild(control);
  return { element, control, setState };
}
