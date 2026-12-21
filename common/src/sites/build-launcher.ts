// Shared by the two credential-free Node preparation programs. A restored
// checkout can have the package but no launcher, or a link whose target has
// lost its execute bit. Look for a usable workspace or PATH alternative too.
export const SITE_BUILD_LAUNCHER = String.raw`
  const missingBuildLauncher = (tool, checkManager = true) => {
    const suffixes = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', '.com'] : [''];
    const hasBin = (dir, name) => suffixes.some(ext => {
      const path = join(dir, name + ext);
      try {
        if (!statSync(path).isFile()) return false;
        if (process.platform !== 'win32') accessSync(path, constants.X_OK);
        return true;
      } catch { return false; }
    });
    const dirs = (childEnv.PATH || '').split(delimiter).map(dir => resolve(project, dir));
    if (checkManager && !dirs.some(dir => hasBin(dir, manager))) return true;
    // A workspace may have its own link even when the package is hoisted.
    for (let dir = project; ; dir = dirname(dir)) {
      if (hasBin(join(dir, 'node_modules/.bin'), tool)) return false;
      if (dir === dirname(dir)) break;
    }
    return !dirs.some(dir => hasBin(dir, tool));
  };
`
