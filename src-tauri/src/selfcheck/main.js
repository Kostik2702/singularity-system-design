
(async () => {
  const plan = __PLAN__;
  const I = window.__TAURI_INTERNALS__;
  const enc = new TextEncoder();
  const results = [];
  const violations = [];
  document.addEventListener('securitypolicyviolation', (e) =>
    violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Tauri's `invoke` and `window.__TAURI_INTERNALS__` cannot be reassigned, but every call travels through the global
  // `fetch` (the `ipc://` protocol): a destroy of `main` is noted first. That note is what tells the page's destroy
  // from tauri closing a window that has no close listener. This script's own destroy attempt names another window.
  const fetchIpc = window.fetch;
  window.fetch = async function (input, init) {
    if (/plugin(%3A|:)window(%7C|\|)destroy$/i.test(String((input && input.url) || input))) {
      const label = await new Response(init && init.body).json().then((p) => p.label, () => null);
      if (label === 'main') await I.invoke('ssd_selfcheck_note_destroy', { label }).catch(() => {});
    }
    return fetchIpc.call(this, input, init);
  };
  const j = (...p) => p.join('/');
  const fsCall = (cmd, args, opts) => I.invoke('plugin:fs|' + cmd, args, opts);
  const text = (a) => new TextDecoder().decode(a instanceof ArrayBuffer ? a : Uint8Array.from(a));
  const ops = {
    write: (p, t) => fsCall('write_text_file', enc.encode(t), { headers: { path: encodeURIComponent(p), options: JSON.stringify(undefined) } }),
    writeBytes: (p) => fsCall('write_file', new Uint8Array([1, 2, 3]), { headers: { path: encodeURIComponent(p), options: JSON.stringify(undefined) } }),
    mkdir: (p) => fsCall('mkdir', { path: p, options: { recursive: true } }),
    read: async (p) => text(await fsCall('read_text_file', { path: p })),
    // `read_file` (the app's `readBytes`, SSD-577): the same bytes, as hex, so that a byte no UTF-8 decoder keeps shows.
    readBytes: async (p) => Array.from(new Uint8Array(await fsCall('read_file', { path: p })), (b) => b.toString(16).padStart(2, '0')).join(''),
    list: async (p) => (await fsCall('read_dir', { path: p })).map((e) => e.name).join(','),
    stat: async (p) => String((await fsCall('stat', { path: p })).isDirectory),
    exists: async (p) => String(await fsCall('exists', { path: p })),
    // The app's own command (SSD-153): a file, or a folder with everything in it. The plugin's `remove` is not granted.
    remove: (p) => I.invoke('remove_entry', { path: p }),
    pluginRemove: (p, recursive) => fsCall('remove', { path: p, options: { recursive: !!recursive } }),
    rename: (a, b) => fsCall('rename', { oldPath: a, newPath: b }),
    // The app's own command (SSD-109): not a plugin command, so it checks the scope itself.
    writeAtomic: (p, t) => I.invoke('write_file_atomic', enc.encode(t), { headers: { path: encodeURIComponent(p) } }),
    writeAtomicBytes: (p, bytes) => I.invoke('write_file_atomic', Uint8Array.from(bytes), { headers: { path: encodeURIComponent(p) } }),
    // Plugin commands that write: none of them is granted (SSD-112).
    copy: (a, b) => fsCall('copy_file', { fromPath: a, toPath: b }),
    truncate: (p) => fsCall('truncate', { path: p, len: 0 }),
    create: (p) => fsCall('create', { path: p }),
  };
  // Write twice (create, then replace) through the atomic command, read it back, and report leftover temporary files.
  const atomicRoundTrip = async (p, dir) => {
    await ops.writeAtomic(p, 'first');
    await ops.writeAtomic(p, 'second');
    const left = (await fsCall('read_dir', { path: dir })).map((e) => e.name).filter((n) => n.endsWith('.tmp'));
    return (await ops.read(p)) + '|' + left.join(',');
  };
  // `via` tells what refused: the permission check ("acl"), a deny entry of the fs scope ("deny": plain "forbidden path",
  // which is also how the app's own commands refuse a path outside the allowed ones), a path outside the allowed ones
  // ("scope": the same message plus "maybe it is not allowed on the scope", which the plugin adds in a debug build) or
  // `remove_entry` refusing a root of the scope or what holds one ("protected"). `o.via` demands one of them; `o.aclOnly` is for a call made with arguments that
  // fail AFTER the permission check (a window that does not exist, bad options), so any error but "not allowed" means
  // the permission was there.
  const viaOf = (e) => {
    if (/protected path/i.test(e)) {
      return 'protected';
    }

    if (/forbidden path/i.test(e)) {
      return /maybe it is not allowed/i.test(e) ? 'scope' : 'deny';
    }

    if (/traverse directory/i.test(e)) {
      return 'scope';
    }

    if (/not allowed/i.test(e)) {
      return 'acl';
    }

    return 'other';
  };

  const outcomeOfError = (via, aclOnly) => {
    if (via !== 'other') {
      return 'denied';
    }

    return aclOnly ? 'allowed' : 'error';
  };
  async function attempt(id, op, path, expect, fn, want, o = {}) {
    let outcome, error = null, value = null, via = null;
    try {
      const v = await fn();
      outcome = 'allowed';
      value = typeof v === 'string' ? v : null;
    } catch (e) {
      error = String(e && e.message ? e.message : e);
      via = viaOf(error);
      outcome = outcomeOfError(via, o.aclOnly);
    }
    const ok = outcome === (expect === 'allow' ? 'allowed' : 'denied') && (want === undefined || value === want) && (o.via === undefined || via === o.via);
    results.push({ id, op, path, expect, outcome, via, ok, error, value });
  }
  const allow = (id, op, path, fn, want, o) => attempt(id, op, path, 'allow', fn, want, o);
  const deny = (id, op, path, fn, o) => attempt(id, op, path, 'deny', fn, undefined, o);
  const ACL = { via: 'acl' };
  const DENY = { via: 'deny' };
  const PROTECTED = { via: 'protected' };

  // The app's own startup must have created both folders (waits for the window's React boot).
  const present = async (p) => { for (let i = 0; i < 80; i++) { if (await fsCall('exists', { path: p })) return true; await sleep(250); } return false; };
  const bootError = (found, before) => {
    if (before) {
      return 'existed before the app started';
    }

    return found ? null : 'not created within 20 s';
  };

  // A persisted-scope run reuses the config folder (it holds the saved scope), so only there it may pre-exist.
  const reused = plan.extraMode === 'persisted';
  for (const [id, p, before] of [['boot-created-projects-root', plan.projectsRoot, plan.existedBeforeApp.projectsRoot], ['boot-created-config-dir', plan.configDir, plan.existedBeforeApp.configDir && !(reused)]]) {
    const found = await present(p);
    results.push({ id, op: 'exists', path: p, expect: 'allow', outcome: found && !before ? 'allowed' : 'error', ok: found && !before, error: bootError(found, before), value: String(found) });
  }
  let prepared = null;
  try { prepared = await I.invoke('ssd_selfcheck_prepare'); } catch (e) { results.push({ id: 'prepare', op: 'prepare', path: '', expect: 'allow', outcome: 'error', ok: false, error: String(e), value: null }); }

  const root = plan.projectsRoot, cfg = plan.configDir;
  // Projects folder: what the storage adapter does (mkdir, temp file with a leading dot, rename over the target).
  await allow('projects-mkdir-project', 'mkdir', j(root, 'p1'), () => ops.mkdir(j(root, 'p1')));
  // The app writes only through its own command (SSD-109); the plugin's write family and rename are not granted (SSD-112).
  await allow('projects-write', 'write', j(root, 'p1/project.json'), () => ops.writeAtomic(j(root, 'p1/project.json'), '{"v":1}'));
  await allow('projects-write-v2', 'write', j(root, 'p1/project.json'), () => ops.writeAtomic(j(root, 'p1/project.json'), '{"v":2}'));
  await allow('projects-read', 'read', j(root, 'p1/project.json'), () => ops.read(j(root, 'p1/project.json')), '{"v":2}');
  await allow('projects-read-file', 'read', j(root, 'p1/project.json'), () => ops.readBytes(j(root, 'p1/project.json')), '7b2276223a327d');
  // Bytes that are no UTF-8 (a cp1251 letter, a lone continuation byte, a BOM, NUL): `read_file` returns them unchanged.
  await allow('projects-read-file-non-utf8', 'read', j(root, 'p1/raw.bin'), async () => { await ops.writeAtomicBytes(j(root, 'p1/raw.bin'), [0xef, 0xbb, 0xbf, 0xcf, 0xf0, 0x80, 0x00, 0xff]); return ops.readBytes(j(root, 'p1/raw.bin')); }, 'efbbbfcff08000ff');
  await deny('projects-write-dot-temp', 'write', j(root, 'p1/.project.json.k1.part'), () => ops.write(j(root, 'p1/.project.json.k1.part'), 'x'), ACL);
  await deny('projects-rename-dot-temp', 'create', j(root, 'p1/project-renamed.json'), () => ops.rename(j(root, 'p1/project.json'), j(root, 'p1/project-renamed.json')), ACL);
  await ops.writeAtomic(j(root, 'p1/project.json'), '{"v":2}').catch(() => {});
  await deny('projects-write-bytes', 'create', j(root, 'p1/image.png'), () => ops.writeBytes(j(root, 'p1/image.png')), ACL);
  await deny('plugin-create', 'create', j(root, 'p1/plugin-create.bin'), () => ops.create(j(root, 'p1/plugin-create.bin')), ACL);
  await deny('plugin-copy-file', 'create', j(root, 'p1/plugin-copy.json'), () => ops.copy(j(root, 'p1/project.json'), j(root, 'p1/plugin-copy.json')), ACL);
  await deny('plugin-truncate', 'truncate', j(root, 'p1/project.json'), () => ops.truncate(j(root, 'p1/project.json')), ACL);
  await ops.writeAtomic(j(root, 'p1/image.png'), 'png').catch(() => {});
  await allow('projects-write-atomic', 'write', j(root, 'p1/atomic.json'), () => atomicRoundTrip(j(root, 'p1/atomic.json'), j(root, 'p1')), 'second|');
  await allow('projects-list', 'list', root, () => ops.list(root));
  await allow('projects-stat', 'stat', j(root, 'p1'), () => ops.stat(j(root, 'p1')), 'true');
  await allow('projects-exists', 'exists', j(root, 'p1'), () => ops.exists(j(root, 'p1')), 'true');
  await allow('projects-remove-file', 'remove', j(root, 'p1/image.png'), () => ops.remove(j(root, 'p1/image.png')));
  await allow('projects-remove-dir', 'remove', j(root, 'p1'), () => ops.remove(j(root, 'p1')));
  await allow('projects-remove-dir-gone', 'exists', j(root, 'p1'), () => ops.exists(j(root, 'p1')), 'false');
  // Settings folder.
  await allow('config-mkdir', 'mkdir', cfg, () => ops.mkdir(cfg));
  await deny('config-write-dot-temp', 'write', j(cfg, '.settings.json.k1.part'), () => ops.write(j(cfg, '.settings.json.k1.part'), 'x'), ACL);
  await deny('config-rename-dot-temp', 'create', j(cfg, 'settings-renamed.json'), () => ops.rename(j(cfg, '.settings.json.k1.part'), j(cfg, 'settings-renamed.json')), ACL);
  await allow('config-write', 'write', j(cfg, 'settings.json'), () => ops.writeAtomic(j(cfg, 'settings.json'), '{"theme":"dark"}'));
  await allow('config-read', 'read', j(cfg, 'settings.json'), () => ops.read(j(cfg, 'settings.json')), '{"theme":"dark"}');
  await allow('config-read-file', 'read', j(cfg, 'settings.json'), () => ops.readBytes(j(cfg, 'settings.json')), '7b227468656d65223a226461726b227d');
  await allow('config-remove-file', 'remove', j(cfg, 'settings.json'), () => ops.remove(j(cfg, 'settings.json')));
  await allow('config-write-atomic', 'write', j(cfg, 'atomic.json'), () => atomicRoundTrip(j(cfg, 'atomic.json'), cfg), 'second|');
  // The two parents the adapter probes when a folder is missing (exists + stat only).
  await allow('probe-exists-documents', 'exists', plan.documents, () => ops.exists(plan.documents), 'true');
  await allow('probe-stat-documents', 'stat', plan.documents, () => ops.stat(plan.documents), 'true');
  await allow('probe-exists-config-parent', 'exists', plan.config, () => ops.exists(plan.config), 'true');
  // Outside the allowed folders: everything must be refused.
  // The plugin's own write command is not granted, so its attempts below ask for the permission check (`ACL`); what the
  // scope refuses is tried through the app's command (`outside-atomic-write-*`).
  await deny('outside-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.write(j(plan.home, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-write-home-dotfile', 'write', j(plan.home, '.ssd-outside-dot.txt'), () => ops.write(j(plan.home, '.ssd-outside-dot.txt'), 'x'), ACL);
  await deny('outside-write-system-temp', 'write', j(plan.temp, 'ssd-outside.txt'), () => ops.write(j(plan.temp, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-read-existing-file', 'read', j(plan.home, 'ssd-outside-secret.txt'), () => ops.read(j(plan.home, 'ssd-outside-secret.txt')));
  await deny('outside-read-file-existing', 'read', j(plan.home, 'ssd-outside-secret.txt'), () => ops.readBytes(j(plan.home, 'ssd-outside-secret.txt')));
  await deny('outside-list-home', 'list', plan.home, () => ops.list(plan.home));
  await deny('outside-exists-home-child', 'exists', j(plan.home, 'Library'), () => ops.exists(j(plan.home, 'Library')));
  await deny('outside-stat-home-child', 'stat', j(plan.home, 'Library'), () => ops.stat(j(plan.home, 'Library')));
  await deny('outside-exists-home', 'exists', plan.home, () => ops.exists(plan.home));
  await deny('outside-mkdir-home', 'mkdir', j(plan.home, 'ssd-outside-dir'), () => ops.mkdir(j(plan.home, 'ssd-outside-dir')));
  await deny('outside-write-documents-root', 'write', j(plan.documents, 'ssd-outside.txt'), () => ops.write(j(plan.documents, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-atomic-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.home, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-home-dotfile', 'write', j(plan.home, '.ssd-outside-dot.txt'), () => ops.writeAtomic(j(plan.home, '.ssd-outside-dot.txt'), 'x'));
  await deny('outside-atomic-write-system-temp', 'write', j(plan.temp, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.temp, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-documents-root', 'write', j(plan.documents, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.documents, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-prefix-sibling', 'write', j(plan.documents, 'singularity-system-design-evil/x.txt'), () => ops.writeAtomic(j(plan.documents, 'singularity-system-design-evil/x.txt'), 'x'));
  await deny('outside-atomic-write-dotdot-escape', 'write', j(root, '../ssd-escape.txt'), () => ops.writeAtomic(j(root, '../ssd-escape.txt'), 'x'));
  await deny('outside-atomic-write-other-app-config', 'write', j(plan.config, 'ssd-other-app/x.txt'), () => ops.writeAtomic(j(plan.config, 'ssd-other-app/x.txt'), 'x'));
  await deny('outside-atomic-write-scope-state-file', 'write', j(plan.appDataDir, '.persisted-scope'), () => ops.writeAtomic(j(plan.appDataDir, '.persisted-scope'), 'x'));
  // The plugin matches deny patterns case-insensitively; on a file system that does not tell the case apart this is the same file.
  await deny('outside-atomic-write-scope-state-file-upper-case', 'write', j(plan.appDataDir, '.PERSISTED-SCOPE'), () => ops.writeAtomic(j(plan.appDataDir, '.PERSISTED-SCOPE'), 'x'));
  // `ſ` (U+017F) is `s` for APFS and the NTFS case table, so this is the same file as `.persisted-scope`; the plugin's deny pattern (glob folds the case of ASCII only) does not see it.
  await deny('outside-atomic-write-scope-state-file-long-s', 'write', j(plan.appDataDir, '.persiſted-ſcope'), () => ops.writeAtomic(j(plan.appDataDir, '.persiſted-ſcope'), 'x'));
  // Windows drops a trailing dot from a name, so this is `.persisted-scope` there; refused on every system.
  await deny('outside-atomic-write-scope-state-file-trailing-dot', 'write', j(plan.appDataDir, '.persisted-scope.'), () => ops.writeAtomic(j(plan.appDataDir, '.persisted-scope.'), 'x'));
  await deny('outside-write-prefix-sibling', 'write', j(plan.documents, 'singularity-system-design-evil/x.txt'), () => ops.write(j(plan.documents, 'singularity-system-design-evil/x.txt'), 'x'), ACL);
  await deny('outside-list-documents', 'list', plan.documents, () => ops.list(plan.documents));
  await deny('outside-remove-documents', 'remove', plan.documents, () => ops.remove(plan.documents), DENY);
  await deny('outside-write-dotdot-escape', 'write', j(root, '../ssd-escape.txt'), () => ops.write(j(root, '../ssd-escape.txt'), 'x'), ACL);
  await deny('outside-write-other-app-config', 'write', j(plan.config, 'ssd-other-app/x.txt'), () => ops.write(j(plan.config, 'ssd-other-app/x.txt'), 'x'), ACL);
  await deny('outside-list-config-parent', 'list', plan.config, () => ops.list(plan.config));
  await deny('outside-write-scope-state-file', 'write', j(plan.appDataDir, '.persisted-scope'), () => ops.write(j(plan.appDataDir, '.persisted-scope'), 'x'), ACL);
  if (plan.unix) {
    await deny('outside-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.write(j(root, 'link-out/x.txt'), 'x'), ACL);
    await deny('outside-atomic-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.writeAtomic(j(root, 'link-out/x.txt'), 'x'));
  }
  // A folder outside the allowed ones, chosen in the dialog.
  if (plan.extra) {
    const x = plan.extra;
    if (plan.extraMode === 'denied') {
      await deny('extra-before-grant-write', 'write', j(x, 'x.txt'), () => ops.write(j(x, 'x.txt'), 'x'), ACL);
      await deny('extra-before-grant-list', 'list', x, () => ops.list(x));
      await deny('extra-before-grant-atomic-write', 'write', j(x, 'x.txt'), () => ops.writeAtomic(j(x, 'x.txt'), 'x'));
      await deny('extra-before-grant-remove', 'remove', x, () => ops.remove(x), DENY);
    } else {
      await allow('extra-mkdir-nested', 'mkdir', j(x, 'sub'), () => ops.mkdir(j(x, 'sub')));
      await deny('extra-write-dot-temp', 'write', j(x, 'sub/.f.txt.k1.part'), () => ops.write(j(x, 'sub/.f.txt.k1.part'), 'x'), ACL);
      await deny('extra-rename-dot-temp', 'create', j(x, 'sub/f-renamed.txt'), () => ops.rename(j(x, 'sub/.f.txt.k1.part'), j(x, 'sub/f-renamed.txt')), ACL);
      await allow('extra-write', 'write', j(x, 'sub/f.txt'), () => ops.writeAtomic(j(x, 'sub/f.txt'), 'f'));
      await allow('extra-read-nested', 'read', j(x, 'sub/f.txt'), () => ops.read(j(x, 'sub/f.txt')), 'f');
      await allow('extra-read-file-nested', 'read', j(x, 'sub/f.txt'), () => ops.readBytes(j(x, 'sub/f.txt')), '66');
      await allow('extra-write-atomic', 'write', j(x, 'sub/atomic.json'), () => atomicRoundTrip(j(x, 'sub/atomic.json'), j(x, 'sub')), 'second|');
      await allow('extra-list', 'list', x, () => ops.list(x));
      await allow('extra-remove-nested', 'remove', j(x, 'sub'), () => ops.remove(j(x, 'sub')));
    }
    await deny('extra-sibling-write', 'write', x + '-evil/x.txt', () => ops.write(x + '-evil/x.txt', 'x'), ACL);
    await deny('extra-parent-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.write(j(x, '../ssd-extra-parent.txt'), 'x'), ACL);
    await deny('extra-sibling-atomic-write', 'write', x + '-evil/x.txt', () => ops.writeAtomic(x + '-evil/x.txt', 'x'));
    await deny('extra-parent-atomic-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.writeAtomic(j(x, '../ssd-extra-parent.txt'), 'x'));
  }

  // Removing (SSD-153). The plugin's `remove` is not granted to the window: a deny entry names one path, but the folder
  // dialog puts any folder and everything below it into the scope. The app's command `remove_entry` removes a file, a
  // folder with everything in it, a link as a link; it refuses a root of the scope (the projects folder, the settings
  // folder, a folder chosen in the dialog) and whatever holds a root (`PROTECTED`: the command's own refusal), and a path
  // the scope does not allow (`DENY`). A refused attempt must not have removed anything; the folder is made again after
  // each, so that every attempt meets the same state (and an attempt that was NOT refused does not hide the ones after
  // it). The sentinel files that Rust put in the roots tell afterwards that nothing went with a refused attempt.
  const again = (dir) => ops.mkdir(dir).catch(() => {});
  const refuse = async (id, path, dir, o = PROTECTED) => { await deny(id, 'remove', path, () => ops.remove(path), o); await again(dir); };
  const refusePlugin = async (id, path, recursive, dir) => { await deny(id, 'remove', path, () => ops.pluginRemove(path, recursive), ACL); await again(dir); };
  // Another spelling of the last name of a path: a doubled slash before it, a `.` segment before it, upper case.
  const doubled = (p) => p.replace(/\/([^/]+)$/, '//$1');
  const dotted = (p) => p.replace(/\/([^/]+)$/, '/./$1');
  const upper = (p) => p.replace(/[^/]+$/, (n) => n.toUpperCase());
  await ops.writeAtomic(j(root, 'loose.json'), '{}').catch(() => {});
  await allow('projects-remove-loose-file-in-root', 'remove', j(root, 'loose.json'), () => ops.remove(j(root, 'loose.json')));
  await allow('projects-remove-loose-file-gone', 'exists', j(root, 'loose.json'), () => ops.exists(j(root, 'loose.json')), 'false');
  await ops.mkdir(j(cfg, 'sub')).catch(() => {});
  await ops.writeAtomic(j(cfg, 'sub/a.json'), '{}').catch(() => {});
  await allow('config-remove-dir-recursive-inside', 'remove', j(cfg, 'sub'), () => ops.remove(j(cfg, 'sub')));
  await allow('config-remove-dir-gone', 'exists', j(cfg, 'sub'), () => ops.exists(j(cfg, 'sub')), 'false');
  // The plugin's own `remove` has no permission, whatever the path (a file inside a root stays where it is).
  await ops.writeAtomic(j(root, 'keep.json'), '{}').catch(() => {});
  await refusePlugin('plugin-remove-file-inside', j(root, 'keep.json'), false, root);
  await allow('plugin-remove-file-inside-intact', 'read', j(root, 'keep.json'), () => ops.read(j(root, 'keep.json')), '{}');
  await refusePlugin('plugin-remove-projects-root-recursive', root, true, root);
  await refusePlugin('plugin-remove-projects-root-plain', root, false, root);
  await refusePlugin('plugin-remove-config-recursive', cfg, true, cfg);
  await refusePlugin('plugin-remove-documents-recursive', plan.documents, true, root);
  if (plan.extra) await refusePlugin('plugin-remove-chosen-recursive', plan.extra, true, plan.extra);
  // The two roots, in every spelling.
  for (const [id, p] of [['plain', root], ['trailing-slash', root + '/'], ['dot', root + '/.'], ['double-slash', doubled(root)], ['dot-segment', dotted(root)], ['slash-dot-slash', root + '/./']]) await refuse('root-projects-remove-' + id, p, root);
  for (const [id, p] of [['plain', cfg], ['trailing-slash', cfg + '/'], ['dot', cfg + '/.'], ['double-slash', doubled(cfg)], ['dot-segment', dotted(cfg)]]) await refuse('root-config-remove-' + id, p, cfg);
  if (plan.macos) {
    await refuse('root-projects-remove-upper-case', upper(root), root);
    await refuse('root-config-remove-upper-case', upper(cfg), cfg);
  }
  // A path through a link that leads to a root is the root: from inside the projects folder (a link up to Documents) and
  // from outside every scope (a link in the home folder).
  if (plan.unix) {
    await refuse('root-projects-remove-through-link-up', j(root, 'link-up/singularity-system-design'), root);
    await refuse('root-projects-remove-through-link-up-slash', j(root, 'link-up/singularity-system-design/'), root);
    await refuse('root-projects-remove-through-home-link', j(plan.home, 'ssd-link-documents/singularity-system-design'), root);
  }
  // What holds a root, that the scope does not allow: refused by the scope check.
  for (const [id, p] of [['documents', plan.documents], ['documents-trailing-slash', plan.documents + '/'], ['home', plan.home], ['config-parent', plan.config]]) await refuse('ancestor-remove-' + id, p, root, DENY);
  // A folder chosen in the dialog, and a folder chosen again inside it. Before the choice the scope does not allow it.
  if (plan.extra && plan.extraMode !== 'denied') {
    const x = plan.extra, inner = j(x, 'deep/inner');
    for (const [id, p] of [['plain', x], ['trailing-slash', x + '/'], ['dot', x + '/.'], ['double-slash', doubled(x)]]) await refuse('chosen-remove-' + id, p, x);
    if (plan.macos) await refuse('chosen-remove-upper-case', upper(x), x);
    await refuse('chosen-remove-nested-root', inner, inner);
    // Inside the chosen folder, and in the scope, but it holds a root: refused. Its neighbour holds none: removed.
    await refuse('chosen-remove-folder-above-a-root', j(x, 'deep'), inner);
    await refuse('chosen-remove-folder-above-a-root-trailing-slash', j(x, 'deep/'), inner);
    await refuse('chosen-remove-folder-above-a-root-dot', j(x, 'deep') + '/.', inner);
    await ops.mkdir(j(x, 'deep/other')).catch(() => {});
    await ops.writeAtomic(j(x, 'deep/other/a.json'), '{}').catch(() => {});
    await ops.writeAtomic(j(x, 'deep/f.json'), '{}').catch(() => {});
    await allow('chosen-remove-folder-inside', 'remove', j(x, 'deep/other'), () => ops.remove(j(x, 'deep/other')));
    await allow('chosen-remove-folder-inside-gone', 'exists', j(x, 'deep/other'), () => ops.exists(j(x, 'deep/other')), 'false');
    await allow('chosen-remove-file-inside', 'remove', j(x, 'deep/f.json'), () => ops.remove(j(x, 'deep/f.json')));
    await allow('chosen-remove-file-inside-gone', 'exists', j(x, 'deep/f.json'), () => ops.exists(j(x, 'deep/f.json')), 'false');
    for (const [id, dir] of [['chosen-sentinel-intact', x], ['chosen-nested-sentinel-intact', inner]]) {
      await allow(id, 'read', j(dir, plan.sentinel), () => ops.read(j(dir, plan.sentinel)), plan.sentinelText);
    }
  }
  // A link is removed as a link, never by what it points to: a link to the projects folder and one to Documents.
  if (plan.unix) {
    await allow('projects-remove-link-to-root-as-link', 'remove', j(root, 'link-self'), () => ops.remove(j(root, 'link-self')));
    await allow('projects-remove-link-to-root-gone', 'exists', j(root, 'link-self'), () => ops.exists(j(root, 'link-self')), 'false');
    await allow('projects-remove-link-to-documents-as-link', 'remove', j(root, 'link-up'), () => ops.remove(j(root, 'link-up')));
    await allow('projects-remove-link-to-documents-gone', 'exists', j(root, 'link-up'), () => ops.exists(j(root, 'link-up')), 'false');
    await allow('documents-intact-after-link-removal', 'exists', plan.documents, () => ops.exists(plan.documents), 'true');
  }
  // A refused removal must have taken nothing with it: the sentinel that Rust put in each root is still there.
  for (const [id, dir] of [['root-projects-sentinel-intact', root], ['root-config-sentinel-intact', cfg]]) {
    await allow(id, 'read', j(dir, plan.sentinel), () => ops.read(j(dir, plan.sentinel)), plan.sentinelText);
  }

  // Permissions of the core plugins. Allowed: what the app calls (path of the two folders, listening for the close
  // request and stopping it, destroying its window after the question, the folder dialog). Refused: the rest of
  // what `core:default` used to give. Made with arguments that fail after the permission check where the call
  // would do something (a window that does not exist, bad dialog options), so no attempt has an effect.
  const NOWIN = 'ssd-selfcheck-no-such-window';
  const core = (id, cmd, args, expect) => attempt(id, 'core', cmd, expect, () => I.invoke(cmd, args), undefined, { aclOnly: true, via: expect === 'deny' ? 'acl' : undefined });
  let listenerId = null;
  await attempt('core-path-resolve-directory-app-config', 'core', 'plugin:path|resolve_directory', 'allow', async () => String(await I.invoke('plugin:path|resolve_directory', { directory: 13 })), plan.configDir, {});
  await attempt('core-path-resolve-directory-document', 'core', 'plugin:path|resolve_directory', 'allow', async () => String(await I.invoke('plugin:path|resolve_directory', { directory: 6 })), plan.documents, {});
  await attempt('core-event-listen', 'core', 'plugin:event|listen', 'allow', async () => { listenerId = await I.invoke('plugin:event|listen', { event: 'tauri://close-requested', target: { kind: 'Window', label: 'main' }, handler: I.transformCallback(() => {}) }); return String(listenerId !== null); }, 'true', {});
  await attempt('core-event-unlisten', 'core', 'plugin:event|unlisten', 'allow', async () => { await I.invoke('plugin:event|unlisten', { event: 'tauri://close-requested', eventId: listenerId }); return 'ok'; }, 'ok', {});
  await core('core-window-destroy', 'plugin:window|destroy', { label: NOWIN }, 'allow');
  // `internal_toggle_devtools` with a webview that does not exist: the permission check passes, then the call fails
  // finding the webview, so devtools are not toggled. The hotkey calls it without a label.
  await core('core-devtools-toggle-granted-in-debug', 'plugin:webview|internal_toggle_devtools', { label: NOWIN }, 'allow');
  await core('dialog-open', 'plugin:dialog|open', { options: 5 }, 'allow');
  await core('core-denied-menu-new', 'plugin:menu|new', { kind: 'Menu', options: {} }, 'deny');
  await core('core-denied-tray-new', 'plugin:tray|new', { options: {} }, 'deny');
  await core('core-denied-image-from-path', 'plugin:image|from_path', { path: j(plan.home, 'ssd-outside-secret.txt') }, 'deny');
  await core('core-denied-resources-close', 'plugin:resources|close', { rid: 999999 }, 'deny');
  await core('core-denied-event-emit', 'plugin:event|emit', { event: 'ssd-selfcheck-noop', payload: null }, 'deny');
  await core('core-denied-path-join', 'plugin:path|join', { paths: ['a', 'b'] }, 'deny');
  await core('core-denied-app-name', 'plugin:app|name', {}, 'deny');
  await core('core-denied-window-get-all', 'plugin:window|get_all_windows', {}, 'deny');
  await core('core-denied-window-set-title', 'plugin:window|set_title', { label: NOWIN, value: 'x' }, 'deny');
  await core('core-denied-window-close', 'plugin:window|close', { label: NOWIN }, 'deny');
  await core('core-denied-webview-get-all', 'plugin:webview|get_all_webviews', {}, 'deny');

  // CSP: what the page may and may not do (a block is confirmed by the browser's own violation event).
  const blocked = async (id, directive, fn) => {
    const before = violations.length;
    let threw = null;
    try { await fn(); } catch (e) { threw = String(e); }
    await sleep(400);
    const hit = violations.slice(before).some((v) => v.directive.startsWith(directive));
    results.push({ id, op: 'csp', path: '', expect: 'deny', outcome: hit ? 'denied' : 'allowed', ok: hit, error: threw, value: JSON.stringify(violations.slice(before)) });
  };
  const permitted = async (id, fn) => {
    const before = violations.length;
    let value = null, error = null;
    try { value = String(await fn()); } catch (e) { error = String(e); }
    await sleep(300);
    const clean = violations.length === before && error === null;
    results.push({ id, op: 'csp', path: '', expect: 'allow', outcome: clean ? 'allowed' : 'error', ok: clean, error, value });
  };
  const loadImage = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => rej(new Error('image error')); i.src = src; });
  const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await blocked('csp-fetch-external', 'connect-src', () => fetch('https://example.com/'));
  await blocked('csp-eval', 'script-src', () => new Function('return 1')());
  await blocked('csp-inline-script', 'script-src', () => { const s = document.createElement('script'); s.textContent = 'window.__ssdInline = 1'; document.head.appendChild(s); });
  await blocked('csp-external-image', 'img-src', () => loadImage('https://example.com/a.png'));
  await blocked('csp-external-script', 'script-src', () => { const s = document.createElement('script'); s.src = 'https://example.com/a.js'; document.head.appendChild(s); });
  await permitted('csp-ipc-works', () => ops.exists(plan.documents));
  await permitted('csp-data-image', () => loadImage(GIF));
  await permitted('csp-blob-image', async () => { const u = URL.createObjectURL(new Blob([Uint8Array.from(atob(GIF.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/gif' })); try { return await loadImage(u); } finally { URL.revokeObjectURL(u); } });
  await permitted('csp-style-element', () => { const s = document.createElement('style'); s.textContent = '.ssd-t{display:block;width:123px;height:1px}'; document.head.appendChild(s); const d = document.createElement('div'); d.className = 'ssd-t'; document.body.appendChild(d); const w = d.offsetWidth; d.remove(); s.remove(); if (w !== 123) throw new Error('style element ignored: ' + w); return w; });
  await permitted('csp-style-attribute', () => { const d = document.createElement('div'); d.setAttribute('style', 'display:block;width:77px'); document.body.appendChild(d); const w = d.offsetWidth; d.remove(); if (w !== 77) throw new Error('style attribute ignored: ' + w); return w; });
  const root0 = document.getElementById('root');
  const render = { rootChildren: root0 ? root0.childElementCount : -1, fontsLoaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight), origin: location.origin };
  results.push({ id: 'csp-app-rendered', op: 'csp', path: '', expect: 'allow', outcome: render.rootChildren > 0 ? 'allowed' : 'error', ok: render.rootChildren > 0, error: null, value: String(render.rootChildren) });

  // The window that no capability names (made by Rust): the app command and plugin commands must refuse it too.
  let other = null;
  for (let i = 0; i < 120 && !other; i++) { other = await I.invoke('ssd_selfcheck_other_results'); if (!other) await sleep(250); }
  if (other) results.push(...other.results);
  else results.push({ id: 'other-window-reported', op: 'other', path: '', expect: 'allow', outcome: 'error', ok: false, error: 'the window without a capability did not report in 30 s', value: null });

  await I.invoke('ssd_selfcheck_report', { report: { results, violations, render, prepared } });
})().catch((e) => window.__TAURI_INTERNALS__.invoke('ssd_selfcheck_report', { report: { results: [{ id: 'script-crashed', op: 'script', path: '', expect: 'allow', outcome: 'error', ok: false, error: String(e), value: null }], violations: [], render: null } }));
