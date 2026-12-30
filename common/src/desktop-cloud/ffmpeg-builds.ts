/**
 * The ffmpeg and ffprobe a chat's commands get where the computer has neither: on the user's
 * computer (freebuff-desktop `services/ffmpeg.ts`) and in a Cloud chat's machine
 * (web `desktop-cloud/ffmpeg-launcher.ts`). Nothing is shipped: a launcher under each name sits at
 * the END of the commands' PATH, so a program the user or the image installed still wins, and the
 * first time one is run it downloads both from the pinned release, checks each file against the
 * size and SHA-256 below, and runs the real program.
 *
 * The files are static GPL builds (John Van Sickle's for Linux and gyan.dev's for Windows are
 * GPLv3; evermeet.cx's and osxexperts.net's for macOS) collected by the ffmpeg-static project. They
 * are run as separate programs and are never part of Freebuff. That project has replaced files under
 * this tag before (its Linux files are 7.0.2), so a pin can stop matching: the install then fails,
 * nothing is kept, and the launcher says ffmpeg could not be installed until the pins move.
 */
export const FFMPEG_TAG = 'b6.1.1'
export const FFMPEG_RELEASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}`
export const FFMPEG_TOOLS = ['ffmpeg', 'ffprobe'] as const
export type FfmpegTool = (typeof FFMPEG_TOOLS)[number]
/** One released `.gz`, as downloaded. */
export type FfmpegPin = { sha256: string; size: number }
/** A platform's two files: `${FFMPEG_RELEASE}/<tool>-<label>.gz`. */
export type FfmpegBuild = { label: string } & Record<FfmpegTool, FfmpegPin>

const windows: FfmpegBuild = {
  label: 'win32-x64',
  ffmpeg: { sha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77', size: 29_581_307 },
  ffprobe: { sha256: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d', size: 29_521_644 },
}

/** By `<platform>-<arch>`, as Node names them. */
export const FFMPEG_BUILDS: Record<string, FfmpegBuild> = {
  'darwin-arm64': {
    label: 'darwin-arm64',
    ffmpeg: { sha256: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa', size: 19_246_198 },
    ffprobe: { sha256: 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be', size: 19_207_077 },
  },
  'darwin-x64': {
    label: 'darwin-x64',
    ffmpeg: { sha256: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106', size: 25_296_431 },
    ffprobe: { sha256: 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186', size: 25_239_438 },
  },
  'linux-x64': {
    label: 'linux-x64',
    ffmpeg: { sha256: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa', size: 29_354_986 },
    ffprobe: { sha256: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067', size: 29_276_839 },
  },
  'linux-arm64': {
    label: 'linux-arm64',
    ffmpeg: { sha256: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0', size: 25_568_691 },
    ffprobe: { sha256: '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8', size: 25_493_573 },
  },
  'win32-x64': windows,
  // The release has no ARM build for Windows, which runs the x64 one.
  'win32-arm64': windows,
}
