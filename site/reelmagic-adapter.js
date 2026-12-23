/*
 * Bridge between the standard js-dos 8 UI and an opt-in ReelMagic-enabled
 * DOSBox or DOSBox-X build. The underlying C++/WASM runtime is built in runtime-port;
 * this file alone does NOT add ReelMagic.
 *
 * Do not enable either MPEG edition until custom WebAssembly output has been
 * built and the game has passed real playback tests.
 */
(function (root) {
  "use strict";
  root.RTZ_ReelMagic = {
    async launch({ element, initFs, dosboxConf, onReady, mouseCapture = false,
                   backend = "dosboxX", pathPrefix = root.RTZ_CONFIG?.runtime?.reelMagicEmulatorsPath }) {
      if (!["dosbox", "dosboxX"].includes(backend)) throw new Error("Unsupported DOSBox engine");
      if (typeof root.Dos !== "function") {
        throw new Error("The js-dos 8 browser runtime has not loaded");
      }
      if (typeof pathPrefix !== "string" || !pathPrefix.trim()) {
        throw new Error("Set runtime.reelMagicEmulatorsPath to the custom wdosbox assets directory");
      }
      const player = root.Dos(element, {
        backend,
        backendLocked: true,
        mouseCapture,
        noCursor: true,
        fastForwardOnBoot: 0,
        pathPrefix: pathPrefix,
        pathSuffix: root.RTZ_CONFIG?.runtime?.jsdos?.pathSuffix,
        dosboxConf: dosboxConf,
        initFs: initFs,
        autoStart: true,
        autoSave: false,
        quickSave: false,
        fsChanges: { local: false },
        renderAspect: "4/3",
        imageRendering: "scanlines",
        theme: root.RTZ_THEME?.current || "light",
        onEvent(event, ci) {
          if (event === "ci-ready") onReady(ci);
        }
      });
      player.setNoCloud?.(true);
      return player;
    }
  };
})(window);
