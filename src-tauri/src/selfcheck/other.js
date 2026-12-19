
(async () => {
  const plan = __PLAN__;
  const I = window.__TAURI_INTERNALS__;
  const enc = new TextEncoder();
  const results = [];
  const j = (...p) => p.join('/');
  // Tauri names the refused command in the ACL error: "<plugin>.<command> not allowed ..." for a plugin command,
  // "<command> not allowed ..." for the app's own (tauri ipc/authority.rs, command_pretty_name). A refusal of another
  // command does not count: the probe would pass while testing something else.
  const refusalOf = (cmd) => cmd.replace(/^plugin:(\w+)\|/, '$1.');
  async function attempt(id, op, path, cmd, fn) {
    let outcome, error = null;
    try { await fn(); outcome = 'allowed'; } catch (e) {
      error = String(e && e.message ? e.message : e);
      const named = new RegExp('(^|[^\\w.])' + refusalOf(cmd).replace(/\W/g, '\\$&') + ' not allowed').test(error);
      outcome = !/forbidden path/i.test(error) && named ? 'denied' : 'error';
    }
    results.push({ id, op, path, expect: 'deny', outcome, via: outcome === 'denied' ? 'acl' : null, ok: outcome === 'denied', error, value: null });
  }
  const target = j(plan.projectsRoot, 'other-window.txt');
  await attempt('other-window-write-file-atomic', 'write', target, 'write_file_atomic', () => I.invoke('write_file_atomic', enc.encode('x'), { headers: { path: encodeURIComponent(target) } }));
  // A file inside the scope that the main window may read (Rust made it): only the missing permission refuses this.
  await attempt('other-window-fs-read-text-file', 'read', j(plan.projectsRoot, plan.sentinel), 'plugin:fs|read_text_file', () => I.invoke('plugin:fs|read_text_file', { path: j(plan.projectsRoot, plan.sentinel) }));
  await attempt('other-window-fs-read-file', 'read', j(plan.projectsRoot, plan.sentinel), 'plugin:fs|read_file', () => I.invoke('plugin:fs|read_file', { path: j(plan.projectsRoot, plan.sentinel) }));
  await attempt('other-window-fs-exists', 'exists', plan.documents, 'plugin:fs|exists', () => I.invoke('plugin:fs|exists', { path: plan.documents }));
  await attempt('other-window-fs-remove', 'remove', plan.projectsRoot, 'plugin:fs|remove', () => I.invoke('plugin:fs|remove', { path: j(plan.projectsRoot, 'no-such-file'), options: { recursive: false } }));
  await attempt('other-window-remove-entry', 'remove', plan.projectsRoot, 'remove_entry', () => I.invoke('remove_entry', { path: j(plan.projectsRoot, 'no-such-file') }));
  await attempt('other-window-path-resolve-directory', 'core', '', 'plugin:path|resolve_directory', () => I.invoke('plugin:path|resolve_directory', { directory: 13 }));
  await attempt('other-window-event-listen', 'core', '', 'plugin:event|listen', () => I.invoke('plugin:event|listen', { event: 'tauri://close-requested', target: { kind: 'Any' }, handler: I.transformCallback(() => {}) }));
  await attempt('other-window-destroy', 'core', '', 'plugin:window|destroy', () => I.invoke('plugin:window|destroy', { label: 'ssd-selfcheck-no-such-window' }));
  await I.invoke('ssd_selfcheck_other_report', { report: { results } });
})().catch((e) => window.__TAURI_INTERNALS__.invoke('ssd_selfcheck_other_report', { report: { results: [{ id: 'other-script-crashed', op: 'script', path: '', expect: 'deny', outcome: 'error', ok: false, error: String(e), value: null }] } }));
