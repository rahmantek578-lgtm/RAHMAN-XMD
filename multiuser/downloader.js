'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const MAX_FILE_BYTES = 45 * 1024 * 1024;
const MAX_ACTIVE_DOWNLOADS = 2;
const DOWNLOAD_TIMEOUT_MS = 120000;
let activeDownloads = 0;

function detectPlatform(input) {
  let parsed;
  try { parsed = new URL(String(input)); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase().replace(/\\.$/, '');
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) return 'youtube';
  if (['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'].includes(host)) return 'tiktok';
  if (['instagram.com', 'www.instagram.com'].includes(host)) return 'instagram';
  return null;
}

function validateMediaUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) return false;
  return Boolean(detectPlatform(input));
}

function mimeForExtension(extension, type) {
  const ext = String(extension || '').toLowerCase();
  if (type === 'audio') {
    if (ext === '.m4a') return 'audio/mp4';
    if (ext === '.mp3') return 'audio/mpeg';
    if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
    return 'audio/webm';
  }
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mkv') return 'video/x-matroska';
  return 'video/mp4';
}

async function downloadMedia(input, type) {
  if (!['audio', 'video'].includes(type)) throw new Error('UNSUPPORTED_MEDIA_TYPE');
  if (!validateMediaUrl(input)) throw new Error('UNSUPPORTED_URL');
  if (activeDownloads >= MAX_ACTIVE_DOWNLOADS) throw new Error('DOWNLOAD_BUSY');
  activeDownloads++;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rahman-xmd-'));
  let keepDirectory = false;
  try {
    const ytdlp = require('youtube-dl-exec');
    const options = {
      noPlaylist: true,
      noWarnings: true,
      noProgress: true,
      noPart: true,
      restrictFilenames: true,
      socketTimeout: 15,
      retries: 1,
      maxFilesize: '45M',
      output: path.join(directory, 'media.%(ext)s'),
      format: type === 'audio'
        ? 'bestaudio[filesize<45M]/bestaudio'
        : 'best[filesize<45M][ext=mp4]/best[filesize<45M]/best'
    };
    const child = ytdlp.exec(input, options, {
      timeout: DOWNLOAD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      windowsHide: true
    });
    await child;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const candidates = entries.filter(entry => entry.isFile() && !entry.name.endsWith('.part'));
    if (candidates.length !== 1) throw new Error('MEDIA_NOT_FOUND');
    const filePath = path.join(directory, candidates[0].name);
    const stat = await fs.stat(filePath);
    if (!stat.size || stat.size > MAX_FILE_BYTES) throw new Error('MEDIA_TOO_LARGE');
    const extension = path.extname(filePath);
    const allowed = type === 'audio'
      ? ['.m4a', '.mp3', '.webm', '.ogg', '.opus']
      : ['.mp4', '.webm', '.mov', '.mkv'];
    if (!allowed.includes(extension.toLowerCase())) throw new Error('UNSUPPORTED_FORMAT');
    keepDirectory = true;
    return {
      directory,
      filePath,
      extension,
      size: stat.size,
      mimetype: mimeForExtension(extension, type)
    };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    if (error && error.code === 'ENOENT') throw new Error('DOWNLOADER_NOT_INSTALLED');
    throw error;
  } finally {
    activeDownloads--;
    if (!keepDirectory) {
      // Failure cleanup is handled in the catch block.
    }
  }
}

async function cleanupDownload(result) {
  if (result && result.directory) {
    await fs.rm(result.directory, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { detectPlatform, validateMediaUrl, downloadMedia, cleanupDownload };
