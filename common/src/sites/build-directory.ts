import {
  SITE_ASSET_CONFIG_PATHS,
  SITE_MAX_ASSET_BYTES,
  siteFileTooLargeMessage,
} from './assets'

// The copy step is the last chance to stop before Publish creates the site
// and its bindings. Asset rules travel inline and have their own checks.
// Keep the path on one bounded line of the preparation protocol.
export const SITE_PUBLISH_ASSET_CHECK = String.raw`
  const checkPublishAsset = (path, assetPath) => {
    if (${JSON.stringify(SITE_ASSET_CONFIG_PATHS)}.includes(assetPath)) return;
    if (lstatSync(path).size > ${SITE_MAX_ASSET_BYTES}) {
      const file = slash(relative(project, path)).replace(/[\x00-\x1f\x7f]/g, '?');
      throw safeError(${JSON.stringify(siteFileTooLargeMessage(''))} + file.slice(0, 300));
    }
  };
`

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
