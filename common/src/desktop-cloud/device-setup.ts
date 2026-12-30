/**
 * Desktop reports this progress value, with a `percent`, while it downloads ffmpeg because
 * something a running command started ran it on a computer without one, and 100 once that is
 * over. It is the only progress of a device step that Cloud records: the chat shows it on the
 * command's row.
 */
export const FFMPEG_SETUP_PROGRESS = 'ffmpeg_setup'
