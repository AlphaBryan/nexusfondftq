// <knight-dragon-animation speed="1" paused no-loop reduced-motion="still" knight-scale="1.5" assets="/sprites"></knight-dragon-animation>
import { createKnightDragon } from './engine.js';

class KnightDragonElement extends HTMLElement {
  static observedAttributes = ['speed', 'paused', 'no-loop', 'reduced-motion', 'knight-scale', 'label'];

  connectedCallback() {
    // A synchronous move during a dashboard refresh keeps the running scene.
    if (this.scene) return;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' }).innerHTML = `
        <style>
          :host { display: block; width: 100%; aspect-ratio: var(--knight-stage-ratio, 416 / 222); pointer-events: none; }
          :host([hidden]) { display: none; }
          canvas { display: block; width: 100%; height: 100%; object-fit: contain; }
        </style>
        <canvas role="img"></canvas>`;
    }
    const canvas = this.shadowRoot.querySelector('canvas');
    canvas.setAttribute('aria-label', this.getAttribute('label') || 'A knight in silver armour fights a red dragon');
    const emit = (name) => () => this.dispatchEvent(new CustomEvent(name));
    this.scene = createKnightDragon(canvas, {
      ...this.options, assets: this.getAttribute('assets') || undefined,
      onReady: emit('ready'), onLoop: emit('loop'), onComplete: emit('complete'),
      onError: (error) => this.dispatchEvent(new CustomEvent('error', { detail: error })),
    });
    this.syncAspect();
  }

  disconnectedCallback() {
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.scene?.destroy();
      this.scene = null;
    });
  }

  get options() {
    return {
      speed: Number(this.getAttribute('speed')) || 1,
      playing: !this.hasAttribute('paused'),
      loop: !this.hasAttribute('no-loop'),
      reducedMotion: this.getAttribute('reduced-motion') || 'still',
      knightScale: Number(this.getAttribute('knight-scale')) || 1,
    };
  }

  syncAspect() {
    const canvas = this.shadowRoot?.querySelector('canvas');
    if (canvas) this.style.setProperty('--knight-stage-ratio', `${canvas.width} / ${canvas.height}`);
  }

  attributeChangedCallback(name, _old, value) {
    if (name === 'label') this.shadowRoot?.querySelector('canvas')?.setAttribute('aria-label', value || '');
    else if (this.scene) { this.scene.update(this.options); this.syncAspect(); }
  }
}

if (!customElements.get('knight-dragon-animation')) customElements.define('knight-dragon-animation', KnightDragonElement);
