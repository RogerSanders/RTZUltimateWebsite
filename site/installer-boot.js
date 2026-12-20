/* Prepare a DOS installer session with an ephemeral C: drive.
 * Saved game bytes are staged under .TMP names and copied into their original
 * locations AFTER installation. No installed game files are persisted.
 */
(function (root) {
  'use strict';
  const BOOT_PATH = 'RTZBOOT.BAT';
  const TEMP_DIR = '_RTZSV';
  const encoder = new TextEncoder();

  function dosPath(input) {
    if (typeof input !== 'string' || !input) throw new Error('Save path is empty');
    const parts = input.replaceAll('\\', '/').split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || !/^[a-zA-Z0-9_~.\-]+$/.test(part))) {
      throw new Error(`Save path is not DOS shell-safe: ${input}`);
    }
    return parts.join('\\');
  }
  function makeInstallerBoot(installer, restored) {
    if (!installer || !installer.command || !installer.workDir || !installer.launch) {
      throw new Error('Installer configuration requires command, workDir, and launch');
    }
    const workDir = dosPath(installer.workDir);
    const staged = [];
    const copyLines = [];
    restored.forEach((file, index) => {
      const original = dosPath(file.path);
      const stageName = `${String(index + 1).padStart(6, '0')}.TMP`;
      staged.push({ path: `${TEMP_DIR}/${stageName}`, contents: file.contents });
      copyLines.push(`IF EXIST C:\\${TEMP_DIR}\\${stageName} COPY C:\\${TEMP_DIR}\\${stageName} C:\\${original} > NUL`);
    });
    // The source is a trusted, locally configured launch command, not user input.
    const lines = [
      '@ECHO OFF',
      'D:',
      installer.command,
      'IF ERRORLEVEL 1 GOTO INSTALL_FAILED',
      'C:',
      ...copyLines,
      `CD \\${workDir}`,
      installer.launch,
      'GOTO INSTALL_DONE',
      ':INSTALL_FAILED',
      'ECHO Installation failed. The game was not started.',
      'PAUSE',
      ':INSTALL_DONE'
    ];
    return {
      initFs: [...staged, { path: BOOT_PATH, contents: encoder.encode(lines.join('\r\n') + '\r\n') }],
      startupCommands: ['C:', `CALL C:\\${BOOT_PATH}`],
      script: lines.join('\r\n') + '\r\n'
    };
  }
  root.RTZ_InstallerBoot = Object.freeze({ makeInstallerBoot, dosPath, BOOT_PATH, TEMP_DIR });
})(typeof window !== 'undefined' ? window : globalThis);
