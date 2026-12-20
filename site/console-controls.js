/* Mouse/touch/keyboard-accessible Retropad controls. Input IDs follow
 * EmulatorJS 4.2.3 emulator.js initControls(), not the game's scripting. */
(() => {
  'use strict';
  window.RTZ_ConsoleControls = (core, getManager) => {
    const panel = document.createElement('div');
    panel.id = 'desktop-controls';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Console controller');
    const common = [['↑',4],['↓',5],['←',6],['→',7]];
    const specific = ['yabause','segaSaturn'].includes(core)
      ? [['Start',3],['A',1],['B',0],['C',8],['X',9],['Y',10],['Z',11],['L',12],['R',13]]
      : ['mednafen_pcfx','pcfx'].includes(core)
        ? [['Run',3],['Select',2],['I',8],['II',0],['III',9],['IV',1],['V',10],['VI',11]]
        : [['Start',3],['Select',2],['Cross',0],['Circle',8],['Square',1],['Triangle',9],['L1',10],['R1',11]];
    const held = new Map();
    const release = (input) => {
      const started = held.get(input);
      if (started === undefined) return;
      held.delete(input);
      // Let a quick mouse click span several emulated input polls.
      setTimeout(() => { if (!held.has(input)) getManager()?.simulateInput(0,input,0); },
        Math.max(0,80-(performance.now()-started)));
    };
    for (const [label,input] of [...common,...specific]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', `Controller ${label}`);
      button.addEventListener('pointerdown', event => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        held.set(input,performance.now());
        getManager()?.simulateInput(0,input,1);
      });
      for (const name of ['pointerup','pointercancel','lostpointercapture'])
        button.addEventListener(name, () => release(input));
      button.addEventListener('click', event => {
        if (event.detail !== 0) return; // keyboard/assistive activation
        getManager()?.simulateInput(0,input,1);
        setTimeout(() => getManager()?.simulateInput(0,input,0),100);
      });
      panel.append(button);
    }
    window.addEventListener('blur', () => { for (const input of held.keys()) release(input); });
    document.body.append(panel);
    return {show(value) { panel.hidden = !value; }};
  };
})();
