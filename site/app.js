/* Return to Zork release browser. No emulator or game is fetched until Play. */
(() => {
  "use strict";
  const config = window.RTZ_CONFIG;
  const saves = window.RTZ_SAVES;
  const $ = (id) => document.getElementById(id);
  const ids = Object.keys(config.editions);
  const groupOrder = [
    { key: "ultimate", title: "Ultimate Edition" },
    { key: "english", title: "Historical releases · English",
      editions: ["dos-floppy", "dos-cd", "dos-reelmagic", "macintosh", "macintosh-ppc", "macintosh-mpeg"] },
    { key: "japanese", title: "Historical releases · Japanese",
      editions: ["fm-towns", "pc-98", "ibm-japan", "pc-fx", "playstation", "saturn"] }
  ];
  let selected = ids.includes(config.defaultEdition) ? config.defaultEdition : ids[0];
  let activeId = null;
  let activeEngine = null;
  let player = null;
  let saveWatcher = null;
  let aborter = null;
  let consoleFrame = null;
  let pendingConsoleSync = null;
  let pendingConsoleTransfer = null;
  let transferBusy = false;
  let shuttingDown = false;
  let switching = false;
  let saveSync = null;
  let activeAssets = null;
  let cacheManagementBusy = false;
  let sessionNumber = 0;
  let busy = false;
  let gameStarted = false;
  let captureMouse = false;
  let mouseInput = null;
  let emulatorFailed = false;
  let selectedDosEngine = config.runtime.defaultDosEngine || "dosbox";
  const dosRuntime = () => config.runtime.dosEngines[selectedDosEngine];
  const gameCache = window.RTZ_GameCache?.create({
    budgetBytes: config.downloadCache?.budgetBytes,
    onStatus: text => { $("cache-status").textContent = text; }
  });

  const edition = (id) => config.editions[id];
  const isDos = (p) => p.engine === "dosbox";
  const isConsole = (p) => p.engine === "emulatorjs";
  const payloadConfigured = (p) => isConsole(p) ? Boolean(p.gameUrl && (!p.requireBios || p.biosUrl)) :
    Boolean((p.requiresInstall || p.cDriveUrl) &&
      (p.requiresInstall ? Boolean(p.discUrl) : (p.discFormat === "none" || Boolean(p.discUrl))));
  const runtimeReady = (p) => p.runtimeReady && (!isDos(p) ||
    (dosRuntime()?.runtimeReady && (!p.reelMagic || dosRuntime().reelMagicReady)));
  const configured = (p) => Boolean(p && runtimeReady(p) && payloadConfigured(p));
  const statusLabel = (p) => !runtimeReady(p) ? "Backend pending" : !payloadConfigured(p) ? "Awaiting files" : "";
  const note = (p) => !runtimeReady(p) ? (p.statusReason || "Selected emulator build is not verified") :
    !payloadConfigured(p) ? "Awaiting game assets and emulator configuration." : "";

  function renderEditions() {
    const groups = $("edition-groups");
    groups.replaceChildren();
    for (const group of groupOrder) {
      const fieldset = document.createElement("fieldset");
      fieldset.className = "edition-group" + (group.key === "ultimate" ? " featured" : "");
      const legend = document.createElement("legend");
      legend.textContent = group.title;
      fieldset.append(legend);
      const list = document.createElement("div");
      list.className = "edition-list";
      const members = ids.filter((candidate) => edition(candidate).group === group.key);
      const preferred = group.editions || members;
      members.sort((a, b) => {
        const rank = id => preferred.includes(id) ? preferred.indexOf(id) : preferred.length;
        return rank(a) - rank(b);
      });
      for (const id of members) {
        const p = edition(id);
        const label = document.createElement("label");
        label.className = "edition";
        const input = document.createElement("input");
        input.type = "radio";
        input.name = "edition";
        input.value = id;
        input.checked = id === selected;
        input.addEventListener("change", () => {
          if (input.checked) void selectEdition(id);
        });
        const body = document.createElement("span");
        body.className = "edition-main";
        const name = document.createElement("strong");
        name.textContent = p.title;
        const platform = document.createElement("small");
        platform.textContent = isDos(p) ? (id.startsWith("macintosh") ? "DOS (Ported)" : "DOS") : p.platform || "";
        body.append(name, platform);
        const status = document.createElement("span");
        status.className = "edition-status" + (!runtimeReady(p) ? " pending" : "");
        status.textContent = statusLabel(p);
        status.hidden = !status.textContent;
        label.append(input, body, status);
        list.append(label);
      }
      fieldset.append(list);
      groups.append(fieldset);
    }
  }

  function lock(value) {
    busy = value;
    const changing = transferBusy || shuttingDown || switching || cacheManagementBusy;
    const starting = busy && !gameStarted;
    document.querySelectorAll('input[name="edition"]').forEach((input) => {
      input.disabled = changing || starting || Boolean(activeId && !configured(edition(input.value)));
    });
    $("dos-engine").disabled = busy || changing;
    $("play-button").textContent = activeId ? "Stop" : "Play";
    // Console startup lives in an iframe and can be stopped immediately.
    // DOS startup keeps its existing Cancel download control until CI-ready.
    $("play-button").disabled = changing || (activeId
      ? starting && !consoleFrame : busy || !configured(edition(selected)));
    $("cache-enabled").disabled = !gameCache || changing || starting;
    $("cache-clear").disabled = !gameCache || changing || starting;
  }

  async function selectEdition(id) {
    if (id === selected) return;
    if (transferBusy || shuttingDown || switching || cacheManagementBusy || (busy && !gameStarted)) {
      refreshSelection();
      return;
    }
    if (!activeId) {
      selected = id;
      refreshSelection();
      return;
    }
    // Restore the old radio immediately: cancel/failure must keep the old
    // edition selected, and no new payload is fetched before confirmation.
    refreshSelection();
    if (!configured(edition(id)) || !window.confirm(`Stop ${edition(activeId).title} and play ${edition(id).title}?\n\nUnsaved in-game progress will be lost. Existing saved games will be synchronized to this browser before switching.`)) return;
    switching = true;
    transferControls();
    let stopped = false;
    try {
      stopped = await end();
      if (stopped) { selected = id; refreshSelection(); }
    } finally { switching = false; transferControls(); }
    if (stopped) await begin();
  }

  function refreshSelection() {
    document.querySelectorAll('input[name="edition"]').forEach((input) => { input.checked = input.value === selected; });
    $("selected-note").textContent = note(edition(selected));
    $("selected-note").hidden = !$("selected-note").textContent;
    $("dos-engine-control").hidden = !isDos(edition(selected));
    $("dos-engine").value = selectedDosEngine;
    lock(busy);
  }

  function setView(mode) {
    $("player-panel").hidden = mode === "closed";
    $("loading-screen").hidden = mode !== "loading";
    $("error-screen").hidden = mode !== "error";
    $("dos-stage").hidden = mode !== "dos";
    $("console-stage").hidden = mode !== "console";
    $("mouse-release-hint").hidden = mode !== "dos" || !captureMouse;
    $("capture-button").hidden = mode !== "dos";
    $("dos-filter-note").hidden = mode !== "dos" || !$("dos-filter-note").textContent;
    $("console-controls-button").hidden = mode !== "console";
    // Keep the state backend available, but no longer offer states in the UI.
    $("save-state-button").hidden = true;
    $("load-state-button").hidden = true;
  }
  function transferControls() {
    const disabled = !gameStarted || transferBusy || shuttingDown || switching;
    for (const id of ["download-saves-button", "upload-saves-button"]) {
      $(id).disabled = disabled;
    }
    lock(busy);
  }
  function updateMouseControls() {
    $("capture-button").textContent = `Mouse capture: ${captureMouse ? "on" : "off"}`;
    $("capture-button").setAttribute("aria-pressed", String(captureMouse));
    $("mouse-release-hint").textContent = captureMouse
      ? "Click game to capture mouse · Right Ctrl releases it (Chrome Esc also works)."
      : "";
    $("mouse-release-hint").hidden = !captureMouse || !gameStarted;
  }
  function updateProgress(bytes, total, heading) {
    $("loading-title").textContent = heading;
    const pb = $("download-progress");
    pb.hidden = false;
    pb.value = total > 0 ? Math.min(100, 100 * bytes / total) : 0;
    $("meter-bytes").textContent = total > 0
      ? `${(bytes / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MiB · ${(100 * bytes / total).toFixed(1)}%`
      : `${(bytes / 1048576).toFixed(1)} MiB downloaded`;
  }
  function freshUrl(url) {
    const parsed = new URL(url, window.location.href);
    parsed.searchParams.set("rtz-revision", `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    return parsed.href;
  }
  async function download(url, name, signal, role) {
    if (gameCache && activeAssets?.[role]) {
      const blob = await gameCache.read(activeAssets[role], {signal,
        onProgress: (bytes,total,phase) => updateProgress(bytes,total,phase + " " + name)});
      return new Uint8Array(await blob.arrayBuffer());
    }
    const response = await fetch(freshUrl(url), { cache: "no-store", signal });
    if (!response.ok || !response.body) throw new Error(`${name}: HTTP ${response.status}`);
    const rawSize = Number(response.headers.get("Content-Length"));
    const size = Number.isSafeInteger(rawSize) && rawSize > 0 ? rawSize : 0;
    const bytes = size ? new Uint8Array(size) : null;
    const chunks = size ? null : [];
    let received = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (bytes && received + value.byteLength > size) throw new Error(`${name}: unexpected file size`);
        if (bytes) bytes.set(value, received); else chunks.push(value);
        received += value.byteLength;
        updateProgress(received, size, `Downloading ${name}`);
      }
    } finally { reader.releaseLock(); }
    if (size && size !== received) throw new Error(`${name}: incomplete download`);
    if (bytes) return bytes;
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    return merged;
  }
  function dosboxConf(p, disc = null, commands = p.launchCommands || []) {
    const mem = Number.isInteger(p.memsize) && p.memsize >= 16 && p.memsize <= 128 ? p.memsize : 32;
    const cyc = /^[\w ,=+-]+$/.test(String(p.cycles || "auto")) ? p.cycles || "auto" : "auto";
    const mount = disc ? disc.format === "directory"
      ? `mount d "./${disc.entry}" -t cdrom\n`
      : `imgmount d "C:\\${disc.entry}" -t cdrom${disc.format === "iso" ? " -fs iso" : ""}\n` : "";
    const machine = p.machine ? `machine=${p.machine}\n` : "";
    const cpuCore = p.cpuCore || "auto";
    const cpuType = p.cpuType ? `cputype=${p.cpuType}\n` : "";
    const mixer = p.mixerBlockSize || p.mixerPrebuffer ?
      `[mixer]\nblocksize=${p.mixerBlockSize || 1024}\nprebuffer=${p.mixerPrebuffer || 100}\n\n` : "";
    const midi = p.mpu401 || p.midiDevice ?
      `[midi]\nmpu401=${p.mpu401 || "intelligent"}\nmididevice=${p.midiDevice || "default"}\nmt32.romdir=MT32\n\n` : "";
    const extra = p.dosboxConfigExtra || "";
    const reel = p.reelMagic ? `[reelmagic]\nenabled=true\nalwaysresident=true\nvgadup5hack=false\n\n` : "";
    const mouseProfile = ["made-320x200", "made-640x480"].includes(p.mouseProfile) ? p.mouseProfile : "";
    const sbType = p.sbType || "sb16";
    const sbBase = p.sbBase || "220", sbIrq = p.sbIrq ?? 7;
    const sbDma = p.sbDma ?? 1, sbHdma = p.sbHdma ?? 5;
    // The shipped editions use SB Pro 2 or SB16. Describe the actual card,
    // using the same resources as [sblaster]; Pro has no high-DMA channel.
    const blaster = `A${sbBase} I${sbIrq} D${sbDma}` +
      (sbType === "sbpro2" ? " T4" : ` H${sbHdma} P330 T6`);
    return `[sdl]\nfullscreen=false\nautolock=false\nsensitivity=100\nrtz_mouse_profile=${mouseProfile}\n\n` +
      `[render]\nframeskip=0\n\n` +
      `[dosbox]\nmemsize=${mem}\n${machine}\n` +
      `[cpu]\ncore=${cpuCore}\n${cpuType}cycles=${cyc}\n\n` +
      `${mixer}${midi}` +
      `[sblaster]\nsbtype=${sbType}\nsbbase=${sbBase}\n` +
      `irq=${sbIrq}\ndma=${sbDma}\nhdma=${sbHdma}\n\n` +
      `${extra}\n${reel}` +
      `[autoexec]\n@echo off\nmount c .\n${mount}set BLASTER=${blaster}\nc:\n${commands.join("\n")}\n`;
  }

  async function loadDosRuntime() {
    if (typeof window.Dos === "function") return;
    const src = config.runtime.jsdos;
    if (!$('jsdos-styles')) {
      const stylesheet = document.createElement("link");
      stylesheet.id = "jsdos-styles";
      stylesheet.rel = "stylesheet";
      stylesheet.href = src.stylesheet;
      document.head.append(stylesheet);
    }
    if (!window.__rtzDosLoading) {
      window.__rtzDosLoading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src.script;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Unable to load the js-dos runtime"));
        document.head.append(script);
      });
    }
    await window.__rtzDosLoading;
    if (typeof window.Dos !== "function") throw new Error("js-dos did not initialize");
  }

  async function loadReelMagicAdapter() {
    const scriptUrl = config.runtime.reelMagicAdapter;
    if (!scriptUrl) throw new Error("No ReelMagic browser adapter is configured");
    if (!window.__rtzReelMagicLoading) {
      window.__rtzReelMagicLoading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = scriptUrl;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Cannot load ReelMagic browser adapter"));
        document.head.append(script);
      });
    }
    await window.__rtzReelMagicLoading;
    const adapter = window.RTZ_ReelMagic;
    if (!adapter || typeof adapter.launch !== "function") {
      throw new Error("ReelMagic adapter did not expose RTZ_ReelMagic.launch");
    }
    return adapter;
  }

  async function launchDos(id, p, signal) {
    const generation = sessionNumber;
    const currentSession = () => activeId === id && sessionNumber === generation && !shuttingDown;
    const runtime = dosRuntime();
    const restored = await saves.load(id);
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const initFs = [];
    if (!p.requiresInstall && p.cDriveUrl) {
      const cZip = await download(p.cDriveUrl, "game files", signal, "cDrive");
      if (cZip.length < 4 || cZip[0] !== 0x50 || cZip[1] !== 0x4b) throw new Error("C: is not a ZIP archive");
      initFs.push(cZip);
    } else if (!p.requiresInstall) {
      throw new Error("Missing C: drive archive for this release");
    }
    let disc = null;
    if (p.discFormat !== "none" && p.discUrl) {
      const data = await download(p.discUrl, "game disc", signal, "disc");
      if (data.byteLength < 128) throw new Error("D: image is too small");
      if (data[0] === 0x50 && data[1] === 0x4b) {
        // Raw ZIP stays compressed until js-dos extracts the initial FS.
        disc = p.discFormat === "directory"
          ? {entry: p.discDirectory, format: "directory"}
          : window.RTZ_DiscArchive.pickDiscImage(data);
        initFs.push(data);
      } else if (p.discFormat === "iso") {
        if (data.byteLength < 32768) throw new Error("D: image is too small to be an ISO");
        disc = { entry: "DISC.ISO", format: "iso" };
        initFs.push({ path: "DISC.ISO", contents: data });
      } else {
        throw new Error("D: disc must be a ZIP containing a CUE and its BIN tracks");
      }
    }
    // The installer starts with an empty C:, creates the game directory, then
    // restores native GAME.nnn/legacy saves from .TMP staging files before launch.
    // For preinstalled editions, retain the existing direct-overlay behaviour.
    let startupCommands = p.launchCommands || [];
    if (p.requiresInstall) {
      const boot = window.RTZ_InstallerBoot.makeInstallerBoot(p.installer, restored);
      initFs.push(...boot.initFs);
      startupCommands = boot.startupCommands;
    } else {
      initFs.push(...restored);
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    $("cancel-button").hidden = true;
    $("loading-title").textContent = "Starting DOSBox";
    $("loading-detail").textContent = "Mounting virtual drives";
    $("player-status").textContent = "Starting";
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    // Display the stage before creating the canvas surface.
    $("dos-stage").hidden = false;
    $("dos-stage").style.visibility = "hidden";
    const onReady = (ci) => {
      if (!ci || !currentSession()) return;
      mouseInput?.dispose();
      mouseInput = window.RTZ_MouseInput.attach($("dos-stage"), ci, captureMouse);
      // The runtime has consumed the ZIPs. Do not retain another full copy of
      // the CD download in the player's original options for the whole session.
      initFs.length = 0;
      const appendLog = line => {
        if (!currentSession()) return;
        const log = $("runtime-log");
        log.textContent = (log.textContent + String(line).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'') + "\n").slice(-24000);
      };
      ci.events().onStdout(appendLog);
      ci.events().onMessage((type, ...args) => {
        if (!currentSession()) return;
        if (["error", "warn"].includes(type)) appendLog(`${type}: ${args.join(" ")}`);
        if (type === "error" && /Uncaught|RuntimeError|Aborted\(/i.test(args.join(" "))) {
          emulatorFailed = true;
          saveWatcher?.stop();
          $("player-status").textContent = "Emulator error";
          $("save-status").textContent = "The emulator stopped unexpectedly. Existing browser saves are preserved; see Emulator log.";
        }
      });
      saveWatcher = saves.createWatcher(ci, restored, (status, count, error) => {
        if (!currentSession()) return;
        $("save-status").textContent = status === "error" ? `Save sync failed: ${error?.message}` : `${count} DOS save file(s) stored locally`;
      }, Number.isFinite(config.savePollMs) ? config.savePollMs : 1000, id);
      saveWatcher.start();
      $("save-status").textContent = `${restored.length} DOS save file(s) restored; autosave monitoring active`;
      $("dos-stage").style.visibility = "visible";
      finishStart("dos");
    };

    if (p.reelMagic) {
      // The selected compiled runtime supplies ReelMagic, not this JS adapter.
      // It receives exactly the same preloaded C: ZIP, D: ISO and save files.
      // Implementations must provide the same filesystem CommandInterface used
      // by the existing save watcher (fsTree/fsReadFile).
      await loadDosRuntime();
      const adapter = await loadReelMagicAdapter();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      player = await adapter.launch({
        element: $("dos-stage"), initFs, dosboxConf: dosboxConf(p, disc, startupCommands),
        onReady, edition: id, mouseCapture: captureMouse,
        backend: runtime.backend, pathPrefix: runtime.pathPrefix
      });
    } else {
      await loadDosRuntime();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      player = window.Dos($("dos-stage"), {
        dosboxConf: dosboxConf(p, disc, startupCommands), initFs,
        backend: runtime.backend,
        backendLocked: true,
        mouseCapture: captureMouse,
        noCursor: true, // Keep the guest's hand/hourglass, not a second host pointer.
        fastForwardOnBoot: 0,
        pathPrefix: runtime.pathPrefix,
        pathSuffix: config.runtime.jsdos.pathSuffix,
        autoStart: true, autoSave: false, quickSave: false, fsChanges: { local: false },
        renderAspect: "4/3", imageRendering: "scanlines", theme: window.RTZ_THEME?.current || "light",
        onEvent: (event, ci) => {
          if (event === "ci-ready") onReady(ci);
        }
      });
      player.setNoCloud?.(true);
    }
  }

  function finishStart(mode) {
    gameStarted = true;
    $("player-status").textContent = "Running";
    $("fullscreen-button").disabled = false;
    $("save-state-button").disabled = false;
    $("load-state-button").disabled = false;
    transferControls();
    setView(mode);
    void refreshCacheSummary();
  }

  function consoleMessage(event) {
    if (event.origin !== window.location.origin || !consoleFrame || event.source !== consoleFrame.contentWindow) return;
    const message = event.data;
    if (!message || typeof message !== "object" || message.edition !== activeId || !String(message.type).startsWith("rtz:")) return;
    switch (message.type) {
      case "rtz:log":
        $("runtime-log").textContent = ($("runtime-log").textContent + '\n' + String(message.text)).slice(-24000);
        break;
      case "rtz:cache-status":
        $("cache-status").textContent = String(message.text).slice(0,500);
        void refreshCacheSummary();
        break;
      case "rtz:running":
        $("save-status").textContent = "Memory cards / backup RAM persist in this browser";
        finishStart("console");
        break;
      case "rtz:save-ok":
        $("save-status").textContent = "Console saves synchronized locally";
        if (pendingConsoleSync) { pendingConsoleSync.resolve(); pendingConsoleSync = null; }
        break;
      case "rtz:save-error":
        $("save-status").textContent = `Save error: ${message.error || "unknown"}`;
        if (pendingConsoleSync) { pendingConsoleSync.reject(new Error(message.error || "Save failed")); pendingConsoleSync = null; }
        break;
      case "rtz:state-status":
        $("save-status").textContent = message.text;
        break;
      case "rtz:transfer-result":
        if (pendingConsoleTransfer?.request === message.request) {
          if (message.error) pendingConsoleTransfer.reject(new Error(message.error));
          else pendingConsoleTransfer.resolve(message.files);
          pendingConsoleTransfer = null;
        }
        break;
      case "rtz:error":
        pendingConsoleTransfer?.reject(new Error(message.error || "Console stopped during save transfer"));
        pendingConsoleTransfer = null;
        pendingConsoleSync?.reject(new Error(message.error || "Console stopped during save sync"));
        pendingConsoleSync = null;
        $("player-status").textContent = "Error";
        $("error-message").textContent = message.error || "Console emulator failed to start";
        consoleFrame?.remove();
        consoleFrame = null;
        activeId = null;
        activeEngine = null;
        gameStarted = false;
        transferControls();
        lock(false);
        setView("error");
        break;
    }
  }
  window.addEventListener("message", consoleMessage);

  // Additional browser mouse-unlock shortcut. Chrome's built-in Escape unlock
  // is controlled by the browser and cannot be disabled by a web page.
  // Install the listener before creating js-dos so captured Right Ctrl is not
  // forwarded as a stray Ctrl keystroke to the DOS application.
  let suppressRightCtrlUp = false;
  window.addEventListener("keydown", (event) => {
    if (event.code !== "ControlRight" || !activeId || activeEngine !== "dosbox" || !gameStarted) return;
    if (!document.pointerLockElement) return;
    suppressRightCtrlUp = true;
    event.preventDefault();
    event.stopImmediatePropagation();
    document.exitPointerLock?.();
  }, true);
  window.addEventListener("keyup", (event) => {
    if (event.code !== "ControlRight" || !suppressRightCtrlUp) return;
    suppressRightCtrlUp = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  async function launchConsole(id, p) {
    $("cancel-button").hidden = true; // EmulatorJS performs its own complete download after the Play click.
    $("player-status").textContent = "Starting console emulator";
    $("loading-title").textContent = "Loading console player";
    $("loading-detail").textContent = "Preparing game files. Progress appears below.";
    const frame = document.createElement("iframe");
    frame.title = `${p.title} emulator`;
    frame.allow = "autoplay; fullscreen; gamepad";
    frame.setAttribute("allowfullscreen", "");
    frame.src = "./console-player.html";
    consoleFrame = frame;
    lock(busy);
    const payload = {
      type: "rtz:start", edition: id, gameID: p.gameID, gameName: `return-to-zork-${id}`,
      core: p.core, gameUrl: activeAssets?.game ? activeAssets.game.source : freshUrl(p.gameUrl),
      biosUrl: activeAssets?.bios ? activeAssets.bios.source : p.biosUrl ? freshUrl(p.biosUrl) : "",
      assets: activeAssets, cacheEnabled: gameCache?.enabled,
      cacheBudgetBytes: config.downloadCache?.budgetBytes,
      loader: config.runtime.emulatorJS.loader,
      dataPath: config.runtime.emulatorJS.dataPath
    };
    frame.addEventListener("load", () => {
      if (consoleFrame === frame && activeId === id) frame.contentWindow.postMessage(payload, window.location.origin);
    }, { once: true });
    $("console-stage").replaceChildren(frame);
    setView("console"); // show console's integrated loading screen
  }

  async function begin() {
    if (busy || cacheManagementBusy || !configured(edition(selected))) return;
    const id = selected;
    const p = edition(id);
    sessionNumber++;
    activeId = id;
    activeEngine = p.engine;
    activeAssets = null;
    gameStarted = false;
    transferControls();
    emulatorFailed = false;
    captureMouse = false;
    updateMouseControls();
    lock(true);
    aborter = new AbortController();
    $("player-edition").textContent = p.title;
    $("player-status").textContent = "Starting";
    $("cancel-button").hidden = false;
    $("save-state-button").disabled = true;
    $("load-state-button").disabled = true;
    $("fullscreen-button").disabled = true;
    $("save-status").textContent = "Checking local saves";
    $("loading-detail").textContent = "Checking the latest game files…";
    $("runtime-log").textContent = "";
    $("runtime-diagnostics").open = false;
    updateProgress(0, 0, "Preparing");
    setView("loading");
    $("player-panel").scrollIntoView({block: "start"});
    try {
      if (gameCache) {
        $("loading-title").textContent = "Checking game updates";
        activeAssets = await gameCache.prepare(config.downloadCache?.manifestUrl || './game-assets.json', id, p, aborter.signal);
      }
      if (isDos(p)) await launchDos(id, p, aborter.signal);
      else if (isConsole(p)) await launchConsole(id, p);
      else throw new Error("No browser emulator installed for this release");
    } catch (error) {
      $("error-message").textContent = error?.name === "AbortError" ? "Download cancelled" : error.message;
      $("player-status").textContent = "Error";
      setView("error");
      if (player) { try { await player.stop(); } catch {} player = null; }
      mouseInput?.dispose();
      mouseInput = null;
      $("dos-stage").replaceChildren();
      $("dos-stage").style.visibility = "";
      activeId = null;
      activeEngine = null;
      lock(false);
    } finally { aborter = null; void refreshCacheSummary(); }
  }

  async function syncSaves() {
    if (saveSync) return saveSync;
    if (!activeId) return;
    const task = (async () => {
      if (saveWatcher) {
        await saveWatcher.sync(true);
      } else if (consoleFrame && activeEngine === "emulatorjs") {
        // A bounded acknowledgement: avoid silently destroying a session after a failed sync.
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            pendingConsoleSync = null;
            reject(new Error("Console did not acknowledge save synchronisation"));
          }, 15000);
          pendingConsoleSync = {
            resolve() { clearTimeout(timeout); resolve(); },
            reject(error) { clearTimeout(timeout); reject(error); }
          };
          consoleFrame.contentWindow.postMessage({ type: "rtz:sync" }, window.location.origin);
        });
      }
    })();
    saveSync = task;
    try { await task; }
    finally { if (saveSync === task) saveSync = null; }
  }
  async function end({discard = false} = {}) {
    if (!activeId || shuttingDown || (transferBusy && !discard)) return false;
    shuttingDown = true;
    transferControls();
    $("player-status").textContent = discard ? "Restarting" : "Saving";
    try {
      if (!discard && gameStarted && !emulatorFailed) await syncSaves();
      await saveWatcher?.stop();
      saveWatcher = null;
      mouseInput?.dispose();
      mouseInput = null;
      if (player) await player.stop();
      player = null;
      consoleFrame?.remove();
      consoleFrame = null;
      $("dos-stage").replaceChildren();
      $("dos-stage").style.visibility = "";
      $("console-stage").replaceChildren();
      activeId = null;
      activeEngine = null;
      activeAssets = null;
      gameStarted = false;
      setView("closed");
      lock(false);
      return true;
    } catch (error) {
      $("player-status").textContent = "Save failed";
      $("save-status").textContent = error.message;
      return false;
    } finally { shuttingDown = false; transferControls(); }
  }
  function consoleTransfer(type, files) {
    if (!consoleFrame || pendingConsoleTransfer) throw new Error("Console save transfer is unavailable or already underway");
    return new Promise((resolve, reject) => {
      const request = `${Date.now()}-${Math.random()}`;
      // Never abandon an in-flight replacement and allow old-session writes
      // again: wait for a definite commit/failure acknowledgement. Read-only
      // export can time out safely.
      const timeout = type === "rtz:replace-saves" ? null : setTimeout(() => {
        pendingConsoleTransfer = null;
        reject(new Error("Console save export did not finish; try again when storage is no longer busy"));
      }, 60000);
      pendingConsoleTransfer = {
        request,
        resolve(value) { clearTimeout(timeout); resolve(value); },
        reject(error) { clearTimeout(timeout); reject(error); }
      };
      consoleFrame.contentWindow.postMessage({type, request, files}, window.location.origin);
    });
  }
  async function downloadSaves() {
    if (!gameStarted || transferBusy || shuttingDown || switching) return;
    const id = activeId, p = edition(id);
    transferBusy = true; transferControls();
    try {
      $("save-status").textContent = "Preparing save download…";
      let files;
      if (isDos(p)) { await syncSaves(); files = await saves.load(id); }
      else files = await consoleTransfer("rtz:export-saves");
      const bytes = window.RTZ_SaveTransfer.pack(id, p.title, isDos(p) ? "dos" : "console", files);
      const url = URL.createObjectURL(new Blob([bytes], {type: "application/zip"}));
      const link = document.createElement("a");
      link.href = url; link.download = `rtz-${id}-saves.zip`;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $("save-status").textContent = `Downloaded ${files.length} save file(s) for ${p.title}`;
    } catch (error) { $("save-status").textContent = `Save download failed: ${error.message}`; }
    finally { transferBusy = false; transferControls(); }
  }
  async function uploadSaves(file) {
    if (!file || !gameStarted || transferBusy || shuttingDown || switching) return;
    const id = activeId, p = edition(id);
    transferBusy = true; transferControls();
    let ended = false;
    try {
      $("save-status").textContent = "Checking save ZIP…";
      if (file.size > window.RTZ_SaveTransfer.MAX_ZIP) throw new Error("Save ZIP is too large");
      const files = await window.RTZ_SaveTransfer.unpack(new Uint8Array(await file.arrayBuffer()), id, isDos(p) ? "dos" : "console");
      if (!window.confirm(`Replace all saved games for ${p.title}?\n\nThe current game session and ALL existing saved games for this edition will be lost and replaced by the ${files.length} file(s) in this ZIP. This cannot be undone. Download a backup first if needed.\n\nOther editions and emulator save states are not affected. The game will restart using the latest game files.\n\nReplace saves and restart?`)) {
        $("save-status").textContent = "Save upload cancelled; nothing replaced";
        return;
      }
      $("save-status").textContent = "Replacing saves and restarting…";
      if (isConsole(p)) await consoleTransfer("rtz:replace-saves", files);
      // Stop/drain the DOS watcher, or remove the now-frozen console iframe.
      // Deliberately do NOT sync the old game's files over the imported set.
      ended = await end({discard: true});
      if (!ended) throw new Error("Could not stop the old session; restart was cancelled");
      if (isDos(p)) await saves.save(files, id); // atomic whole-edition replacement
      transferBusy = false; lock(false);
      await begin();
    } catch (error) {
      $("save-status").textContent = `Save upload failed: ${error.message}`;
      if (ended) {
        $("error-message").textContent = `Save upload failed: ${error.message}. The old session has ended. Use Try again to launch with the saves currently stored.`;
        setView("error");
      }
    } finally {
      transferBusy = false;
      if (!activeId) lock(false);
      transferControls();
    }
  }
  async function refreshCacheSummary() {
    if (!gameCache) { $("cache-summary").textContent = "Unavailable"; return; }
    try {
      const state = await gameCache.stats();
      $("cache-summary").textContent = state.supported
        ? (state.bytes / 1024 ** 3).toFixed(2) + " / " + (state.budget / 1024 ** 3).toFixed(0) + " GiB"
        : "Unavailable";
    } catch { $("cache-summary").textContent = "Unavailable"; }
  }
  $("cache-enabled").checked = gameCache?.enabled ?? false;
  $("cache-enabled").addEventListener("change", () => gameCache?.setEnabled($("cache-enabled").checked));
  $("cache-clear").addEventListener("click", async () => {
    if (!gameCache || cacheManagementBusy || (busy && !gameStarted)) return;
    if (!window.confirm("Clear downloaded game data?\n\nCached game images will be removed and downloaded again when needed. Saved games and emulator save states will NOT be removed. Running games will not be stopped.")) return;
    cacheManagementBusy = true; lock(busy);
    try { await gameCache.clear(); await refreshCacheSummary(); }
    catch (error) { $("cache-status").textContent = "Could not clear game downloads: " + error.message; }
    finally { cacheManagementBusy = false; lock(busy); }
  });
  window.addEventListener("rtz:game-cache-change", () => { void refreshCacheSummary(); });
  $("play-button").addEventListener("click", () => {
    if (transferBusy || shuttingDown || switching || cacheManagementBusy) return;
    if (activeId) void end();
    else void begin();
  });
  $("download-saves-button").addEventListener("click", () => { void downloadSaves(); });
  $("upload-saves-button").addEventListener("click", () => {
    if (gameStarted && !transferBusy && !shuttingDown) $("upload-saves-file").click();
  });
  $("upload-saves-file").addEventListener("change", () => {
    const file = $("upload-saves-file").files?.[0];
    $("upload-saves-file").value = ""; // allow selecting the same ZIP again
    void uploadSaves(file);
  });
  for (const [id,action] of [["save-state-button","save"],["load-state-button","load"]]) {
    $(id).addEventListener("click", () => {
      if (consoleFrame && gameStarted) consoleFrame.contentWindow.postMessage(
        {type:"rtz:state",action}, window.location.origin);
    });
  }
  $("retry-button").addEventListener("click", () => { if (!busy) void begin(); });
  $("cancel-button").addEventListener("click", () => aborter?.abort());
  $("capture-button").addEventListener("click", () => {
    captureMouse = !captureMouse;
    if (!captureMouse) document.exitPointerLock?.();
    player?.setMouseCapture?.(captureMouse);
    mouseInput?.setCapture(captureMouse);
    updateMouseControls();
  });
  $("console-controls-button").addEventListener("click", () => {
    consoleFrame?.contentWindow.postMessage({type: "rtz:controls"}, window.location.origin);
  });
  $("fullscreen-button").addEventListener("click", () => {
    if (player) player.setFullScreen(true);
    else if (consoleFrame) void $("viewport").requestFullscreen?.();
  });
  function syncBeforeLeaving() {
    if (!gameStarted || transferBusy || shuttingDown || emulatorFailed) return;
    void syncSaves().catch(error => {
      $("save-status").textContent = `Save sync failed: ${error.message}`;
    });
  }
  // Hidden is the earliest reliable opportunity. pagehide also covers closing,
  // refresh/navigation and bfcache entry. Neither can prolong tab teardown or
  // guarantee that asynchronous worker/IndexedDB work finishes before exit.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") syncBeforeLeaving();
  });
  window.addEventListener("pagehide", syncBeforeLeaving);
  $("dos-engine").addEventListener("change", () => {
    if (busy || !config.runtime.dosEngines[$("dos-engine").value]) return;
    selectedDosEngine = $("dos-engine").value;
    renderEditions();
    refreshSelection();
  });
  $("dos-stage").addEventListener("rtz-render-status", event => {
    $("dos-filter-note").textContent = event.detail;
    $("dos-filter-note").hidden = !event.detail;
  });
  window.addEventListener("rtz:themechange", () => player?.setTheme?.(window.RTZ_THEME.current));
  renderEditions();
  refreshSelection();
  void refreshCacheSummary();
})();
