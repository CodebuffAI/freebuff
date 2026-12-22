// Included verbatim in both credential-free preparation programs. Keep the
// same leaf name under the fallback so static collectors (including older
// Desktops) skip its logs and private cache at any depth.
export const SITE_BUILD_DIRECTORY = String.raw`
  const out = await (async () => {
    const leaf = 'freebuff-sites-build';
    const marker = '.freebuff-generated';
    const create = async (dir) => {
      await mkdir(dir);
      await writeFile(join(dir, marker), 'Freebuff Sites build output\n', { flag: 'wx' });
      return dir;
    };
    const marked = async (dir) => {
      if (!(await lstat(dir)).isDirectory()) throw buildConflict();
      const file = join(dir, marker);
      if (!await exists(file)) return false;
      if (!(await lstat(file)).isFile()) throw buildConflict();
      return true;
    };
    const primary = join(project, leaf);
    if (!await exists(primary)) return create(primary);
    if (await marked(primary)) return primary;

    // Never take ownership of an existing unmarked directory. A preexisting
    // parent is usable only when it already contains our marked output.
    const parent = join(project, 'freebuff-publish');
    const fallback = join(parent, leaf);
    if (!await exists(parent)) {
      await mkdir(parent);
      return create(fallback);
    }
    if (!(await lstat(parent)).isDirectory() || !await exists(fallback) || !await marked(fallback)) throw buildConflict();
    return fallback;
  })();
  const buildDirectory = slash(relative(project, out));
`
