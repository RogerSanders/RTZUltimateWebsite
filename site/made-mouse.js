/* Absolute pointer coordinates use the displayed canvas rectangle (CSS pixels),
 * never its backing-store size/DPI or the movie's raw aspect ratio. */
(function(root) {
  "use strict";
  root.RTZ_MouseInput = {
    attach(stage, ci, initiallyCaptured = false) {
      let captured = initiallyCaptured;
      const pointer = typeof root.PointerEvent === "function";
      const events = pointer ? ["pointermove", "pointerdown", "pointerup"] : ["mousemove", "mousedown", "mouseup"];
      function handle(event) {
        const target = event.target;
        // The js-dos sidebar can lock the pointer independently of the page's
        // capture toggle. Locked movement must reach its ordinary relative
        // handler, never re-arm the MADE absolute-position correction.
        if (captured || document.pointerLockElement || !target || !stage.contains(target)) return;
        // js-dos 8 places a transparent mouse overlay above the canvas. Its
        // buttons/menus must retain their own handlers, but the bare overlay
        // must use the canvas's rectangle, not the larger letterboxed root.
        const canvas = target.tagName === "CANVAS" ? target :
          target.classList?.contains("emulator-mouse-overlay") ?
            stage.querySelector("canvas.emulator-canvas") : null;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
        const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
        ci.sendMouseMotion(x, y);
        if (event.type.endsWith("down") || event.type.endsWith("up")) {
          if (event.type.endsWith("down")) canvas.focus?.({preventScroll: true});
          const button = event.button === 2 ? 1 : event.button === 1 ? 2 : 0;
          ci.sendMouseButton(button, event.type.endsWith("down"));
        }
        // Replace js-dos's default absolute mapper, rather than sending a
        // second event through its raw-frame-aspect mapping afterward.
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      function releaseTarget() { ci.sendMouseRelativeMotion(0, 0); }
      function keyboard() { if (!captured) releaseTarget(); }
      function lockChanged() { if (document.pointerLockElement) releaseTarget(); }
      for (const type of events) stage.addEventListener(type, handle, true);
      root.addEventListener("keydown", keyboard, true);
      document.addEventListener("pointerlockchange", lockChanged);
      return {
        setCapture(value) { captured = Boolean(value); releaseTarget(); },
        dispose() {
          for (const type of events) stage.removeEventListener(type, handle, true);
          root.removeEventListener("keydown", keyboard, true);
          document.removeEventListener("pointerlockchange", lockChanged);
        }
      };
    }
  };
})(window);
