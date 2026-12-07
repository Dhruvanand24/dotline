/*
 * DOTLINE — input. One verb: TAP (anywhere on screen, or Space / any arrow / A / D / J / K).
 * A tap fires whichever dot is due. Plus { type: 'restart' | 'confirm' | 'back' }.
 */
(function (DL) {
  'use strict';

  const TAP_KEYS = new Set([' ', 'a', 'A', 'd', 'D', 'j', 'J', 'k', 'K', 's', 'S', 'w', 'W', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

  class Input {
    constructor(surface, onAction) {
      surface.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        onAction({ type: 'tap' });
      }, { passive: false });
      surface.addEventListener('contextmenu', (e) => e.preventDefault());
      surface.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

      window.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        let action = null;
        if (TAP_KEYS.has(e.key)) action = { type: 'tap' };
        else if (e.key === 'r' || e.key === 'R') action = { type: 'restart' };
        else if (e.key === 'Enter') action = { type: 'confirm' };
        else if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') action = { type: 'back' };
        if (!action) return;
        e.preventDefault();
        if (e.repeat) return;           // holding a key is never an input
        onAction(action);
      });
    }
  }

  DL.Input = Input;
})(globalThis.DL = globalThis.DL || {});
