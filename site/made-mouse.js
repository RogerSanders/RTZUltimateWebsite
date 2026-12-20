/* Absolute pointer coordinates use the displayed canvas rectangle (CSS pixels),
 * never its backing-store size/DPI or the movie's raw aspect ratio. */
(function(root) {
  "use strict";
  root.RTZ_MouseInput = {
    attach(stage, ci, initiallyCaptured = false) {
      let captured = initiallyCaptured;
      const pointer = typeof root.PointerEvent === "function";
      const events = pointer ? ["pointermove", "pointerdown", "pointerup"] : ["mousemove", "mousedown", "mouseup"];
      const holdMs = 500, moveTolerance = 10, clickMs = 50;
      const touchPointers = new Set();
      let touch = null, pulse = null, lastInput = "mouse", lastTouchAt = -Infinity;
      function consume(event) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      function touchCanvas(target) {
        return target && stage.contains(target) ?
          target.tagName === "CANVAS" ? target :
          target.classList?.contains("emulator-mouse-overlay") ?
            stage.querySelector("canvas.emulator-canvas") : null : null;
      }
      function touchPosition(event, canvas) {
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return null;
        return {
          x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
          y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
          inside: event.clientX >= rect.left && event.clientX <= rect.right &&
            event.clientY >= rect.top && event.clientY <= rect.bottom
        };
      }
      function releasePulse() {
        if (!pulse) return;
        root.clearTimeout(pulse.timer);
        ci.sendMouseButton(pulse.button, false);
        pulse = null;
      }
      function touchClick(button, point) {
        releasePulse();
        ci.sendMouseMotion(point.x, point.y);
        ci.sendMouseButton(button, true);
        // Give the guest time to observe a tap, even if the browser delivers
        // touch release and the hold deadline almost simultaneously.
        pulse = {button, timer: root.setTimeout(releasePulse, clickMs)};
      }
      function cancelGesture() {
        if (!touch) return;
        root.clearTimeout(touch.timer);
        touch.cancelled = true;
      }
      function releasePointer(id) {
        try {
          if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id);
        } catch (_) { /* The browser may already have released this pointer. */ }
      }
      function clearTouch() {
        cancelGesture();
        touch = null;
        const ids = [...touchPointers];
        touchPointers.clear();
        for (const id of ids) releasePointer(id);
        releasePulse();
      }
      function handleTouch(event) {
        const down = event.type === "pointerdown";
        const canvas = down ? touchCanvas(event.target) : touch?.canvas;
        if (down ? !canvas : !touchPointers.has(event.pointerId)) {
          if (down) cancelGesture();
          return;
        }
        lastInput = "touch";
        lastTouchAt = Date.now();
        consume(event);
        if (down) {
          touchPointers.add(event.pointerId);
          try { stage.setPointerCapture?.(event.pointerId); } catch (_) {}
          if (touchPointers.size !== 1) { cancelGesture(); return; }
          const point = touchPosition(event, canvas);
          if (!point) return;
          touch = {id: event.pointerId, canvas, point, startX: event.clientX,
            startY: event.clientY, fired: false, cancelled: !point.inside};
          if (touch.cancelled) return;
          canvas.focus?.({preventScroll: true});
          ci.sendMouseMotion(point.x, point.y);
          const gesture = touch;
          touch.timer = root.setTimeout(() => {
            if (touch !== gesture || touch.cancelled || touchPointers.size !== 1) return;
            touch.fired = true;
            touchClick(1, touch.point);
          }, holdMs);
          return;
        }
        const interrupted = event.type === "pointercancel" || event.type === "lostpointercapture";
        if (interrupted) {
          cancelGesture();
          releasePulse();
        } else if (touch?.id === event.pointerId) {
          const point = touchPosition(event, touch.canvas);
          if (!point || !point.inside || Math.hypot(event.clientX - touch.startX, event.clientY - touch.startY) > moveTolerance)
            cancelGesture();
          if (point) {
            touch.point = point;
            ci.sendMouseMotion(point.x, point.y);
          }
        }
        if (event.type !== "pointermove") {
          touchPointers.delete(event.pointerId);
          if (touch?.id === event.pointerId) {
            root.clearTimeout(touch.timer);
            if (!interrupted && !touch.cancelled && !touch.fired) touchClick(0, touch.point);
            touch = null;
          }
          releasePointer(event.pointerId);
        }
      }
      function suppressTouchDefault(event) {
        if (!touchCanvas(event.target) && event.target !== stage) return;
        // Compatibility clicks on Safari can be MouseEvents without a
        // pointerType. A real mouse pointer event resets lastInput first.
        if (event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents ||
            (!event.pointerType && lastInput === "touch" && Date.now() - lastTouchAt < 1500)) consume(event);
      }
      function suppressCompatibilityTouch(event) {
        // Pointer Events own touch input here. Do not let an emulator's
        // parallel Touch Events handler turn the same gesture into a left tap.
        if (pointer && (touchCanvas(event.target) || event.target === stage)) consume(event);
      }
      function handle(event) {
        if (pointer && event.pointerType === "touch") { handleTouch(event); return; }
        lastInput = event.pointerType || "mouse";
        if (event.type.endsWith("down")) clearTouch();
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
      function keyboard() { clearTouch(); if (!captured) releaseTarget(); }
      function lockChanged() { if (document.pointerLockElement) { clearTouch(); releaseTarget(); } }
      function visibilityChanged() { if (document.hidden) clearTouch(); }
      for (const type of events) stage.addEventListener(type, handle, true);
      for (const type of ["pointercancel", "lostpointercapture"]) stage.addEventListener(type, handleTouch, true);
      for (const type of ["click", "contextmenu"]) stage.addEventListener(type, suppressTouchDefault, true);
      for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"])
        stage.addEventListener(type, suppressCompatibilityTouch, {capture: true, passive: false});
      root.addEventListener("keydown", keyboard, true);
      root.addEventListener("blur", clearTouch);
      document.addEventListener("pointerlockchange", lockChanged);
      document.addEventListener("visibilitychange", visibilityChanged);
      return {
        setCapture(value) { clearTouch(); captured = Boolean(value); releaseTarget(); },
        dispose() {
          clearTouch();
          for (const type of events) stage.removeEventListener(type, handle, true);
          for (const type of ["pointercancel", "lostpointercapture"]) stage.removeEventListener(type, handleTouch, true);
          for (const type of ["click", "contextmenu"]) stage.removeEventListener(type, suppressTouchDefault, true);
          for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"])
            stage.removeEventListener(type, suppressCompatibilityTouch, true);
          root.removeEventListener("keydown", keyboard, true);
          root.removeEventListener("blur", clearTouch);
          document.removeEventListener("pointerlockchange", lockChanged);
          document.removeEventListener("visibilitychange", visibilityChanged);
        }
      };
    }
  };
})(window);
