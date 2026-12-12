# Windows drive-root projects (`C:\`) and `realpath`

## Symptom

A local project rooted at a Windows drive (`C:\`, `D:\`) breaks in Freebuff
Desktop:

- opening the project or running its device tools fails with
  `Open the enrolled project first` / `Reconnect this local folder to use its tools`;
- after an app update, the folder can be registered as a *new* project with a new
  cloud project id, and the previous cloud project (and its chats) becomes
  unreachable.

## Cause

On Windows, Bun's async `fs.promises.realpath("C:\\")` returns the drive-relative
form `"C:"` instead of `"C:\\"`:

```ts
await realpath('C:\\') // -> "C:"
path.isAbsolute('C:')  // -> false
```

Because `"C:"` is not absolute, later `path.resolve('C:', ...)` calls resolve
against the orchestrator's install directory instead of the drive root. Every
lookup keyed by the project root then misses, so the registry, the device
executor, and the reconnect approval all disagree about which folder `C:\` is.

## Fix

Normalize drive-only paths after every `realpath` on Windows, and before using a
drive-only path as a project root or cache key:

```ts
import { normalizeWindowsDriveRoot, realpathNormalized } from '@codebuff/common/desktop-cloud/windows-drive-root'

const root = await realpathNormalized(fs.promises.realpath, projectPath)
// or, for a value that is already resolved:
const root = normalizeWindowsDriveRoot(maybeDriveRelative)
```

Apply it wherever a realpath result becomes a root or key, including:

- project registry path resolution (`resolveProjectPath`);
- `safeProjectDirectory` (canonical root and resolved candidate);
- device folder identity (`deviceFolderIdentity`);
- device executor cwd (`createDeviceExecutor`);
- `ensureDeviceThread` root;
- device connection `start` / `startFolder` root and realpath key;
- shared-folder comparison.

Also make project identity migration idempotent: if a lookup fails during
startup, do not create a replacement project or delete/remap the existing one.

## Tests

`common/src/desktop-cloud/windows-drive-root.test.ts` covers the drive-only
normalization and a realpath wrapper with an injected realpath function.
