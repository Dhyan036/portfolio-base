#!/usr/bin/env node
/**
 * GALLERY BUILD
 *
 *   node tools/build-gallery.mjs           build once
 *   node tools/build-gallery.mjs --watch   rebuild when a photo is added
 *
 * Reads every folder in images/projects/<slug>/ as a project, keeps the
 * metadata from data/projects.json, reads each photo's real pixel size and
 * writes data/gallery.json - the manifest plus the layout the page renders.
 *
 * Placements are reused from the previous build, so dropping a photo into a
 * folder only grows that project's circle instead of reshuffling the map.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { FRAME, frameOf, LAYOUT_VERSION, layoutGallery, verifyLayout } from './gallery-layout.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Project media lives in assets/projects/<slug>/ so the images are tracked with
// the repository; images/projects/ is still read for older photo sets.
const PROJECTS_DIR = path.join(ROOT, 'assets', 'projects');
const PROJECTS_DIRS = [PROJECTS_DIR, path.join(ROOT, 'images', 'projects')];
const DATA_DIR = path.join(ROOT, 'data');
const PROJECTS_JSON = path.join(DATA_DIR, 'projects.json');
const OUTPUT = path.join(DATA_DIR, 'gallery.json');

const IMAGE_RE = /\.(jpe?g|png|webp|gif)$/i;

// A project's video links live in a plain notepad file next to its photos.
const VIDEO_FILES = ['videos.txt', 'video.txt'];
const args = new Set(process.argv.slice(2));
const watchMode = args.has('--watch') || args.has('-w');

// exifr is optional: without it the build still works, captions just fall
// back to the filename and the sidecar file.
const exifr = await import('exifr').then((m) => m.default || m).catch(() => null);

/* ------------------------------------------------------------------ */
/* Captions                                                            */
/* ------------------------------------------------------------------ */

// 20260315 | 2026-03-15 | 2026_03_15 | 2026.03.15, also inside IMG_/PXL_ names
const DATE_RE = /(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)/;

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// First match wins: sidecar override, filename convention, EXIF, blank.
// The file's mtime is deliberately ignored - it is the copy date, not the
// date the photo was taken.
async function resolveMeta(file, fullPath, captions = {}) {
  const [head, ...rest] = path.parse(file).name.split('__');
  const sidecar = captions[file] || {};

  let date = sidecar.date || '';
  if (!date) {
    const match = head.match(DATE_RE);
    if (match) date = `${match[1]}-${match[2]}-${match[3]}`;
  }

  if (!date && exifr) {
    try {
      const exif = await exifr.parse(fullPath, ['DateTimeOriginal', 'CreateDate']);
      const shot = exif && (exif.DateTimeOriginal || exif.CreateDate);
      if (shot) date = iso(new Date(shot));
    } catch {
      // unreadable metadata is fine: the print just has no date
    }
  }

  const text = sidecar.text != null
    ? String(sidecar.text)
    : rest.join(' ').replace(/[-_]+/g, ' ').trim();

  return { date, text };
}

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

// Read the real gallery numbers out of config/app.config.js instead of
// keeping a second copy that can drift.
function loadConfig() {
  const fallback = {
    pad: 6,
    density: 0.75,
    candidates: 60,
    jitter: 0.1,
    maxRot: 6,
    compact: 40,
    projectGap: 240,
    clusterMargin: 900,
  };
  try {
    const source = fs.readFileSync(path.join(ROOT, 'config', 'app.config.js'), 'utf8');
    const sandbox = {
      window: { location: { origin: 'http://localhost', pathname: '/' } },
      document: {},
      localStorage: { getItem: () => null },
    };
    vm.runInNewContext(
      source + '\n;globalThis.__galleryConfig = AppConfig.getGallery();',
      sandbox,
      { timeout: 1000 }
    );
    return { ...fallback, ...sandbox.__galleryConfig };
  } catch (err) {
    console.warn(`[gallery] using default layout numbers (${err.message})`);
    return fallback;
  }
}

/* ------------------------------------------------------------------ */
/* Image dimensions                                                    */
/* ------------------------------------------------------------------ */

function parseImageSize(buf) {
  if (!buf || buf.length < 26) return null;

  // PNG
  if (buf.length > 24 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf.toString('ascii', 12, 16) === 'IHDR') {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }

  // GIF
  if (buf.toString('ascii', 0, 3) === 'GIF') {
    return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }

  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8 ') {
      const start = 26;
      if (buf[start] === 0x9d && buf[start + 1] === 0x01 && buf[start + 2] === 0x2a) {
        return {
          w: buf.readUInt16LE(start + 3) & 0x3fff,
          h: buf.readUInt16LE(start + 5) & 0x3fff,
        };
      }
    }
    if (kind === 'VP8L' && buf[20] === 0x2f) {
      const b = buf.subarray(21);
      const w = 1 + (((b[1] & 0x3f) << 8) | b[0]);
      const h = 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6));
      return { w, h };
    }
    if (kind === 'VP8X') {
      return {
        w: 1 + buf.readUIntLE(24, 3),
        h: 1 + buf.readUIntLE(27, 3),
      };
    }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const length = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf &&
          marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + length;
    }
  }

  return null;
}

async function readImageSize(file) {
  try {
    const handle = await fsp.open(file, 'r');
    try {
      const head = Buffer.alloc(128 * 1024);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      let size = parseImageSize(head.subarray(0, bytesRead));

      if (!size) {
        const stat = await handle.stat();
        if (stat.size > bytesRead) {
          const full = Buffer.alloc(stat.size);
          const read = await handle.read(full, 0, stat.size, 0);
          size = parseImageSize(full.subarray(0, read.bytesRead));
        }
      }

      return size && size.w > 0 && size.h > 0 ? size : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Discovery                                                           */
/* ------------------------------------------------------------------ */

async function readProjectMeta() {
  try {
    const text = (await fsp.readFile(PROJECTS_JSON, 'utf8')).replace(/^\uFEFF/, '');
    const data = JSON.parse(text);
    return Array.isArray(data) ? data : data.projects || [];
  } catch (err) {
    console.warn(`[gallery] data/projects.json not read (${err.message})`);
    return [];
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function listFolders(dir) {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  } catch {
    return [];
  }
}

// The first root that actually holds the slug's folder wins.
async function projectFolder(slug) {
  for (const base of PROJECTS_DIRS) {
    const dir = path.join(base, slug);
    try {
      if ((await fsp.stat(dir)).isDirectory()) return dir;
    } catch {
      // not in this root
    }
  }
  return path.join(PROJECTS_DIRS[0], slug);
}

const YOUTUBE_ID = /(?:youtu\.be\/|youtube\.com\/(?:watch\?[^#\s]*?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/;

function youtubeId(text) {
  const value = String(text || '').trim();
  const match = value.match(YOUTUBE_ID);
  if (match) return match[1];
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  return '';
}

// A public channel post plays through Telegram's own widget, so the line only
// needs the post link. t.me/c/<id>/<message> is a private channel and cannot
// be embedded: those links carry no username for the widget to read.
const TELEGRAM_POST = /(?:t\.me|telegram\.me|telegram\.dog)\/(?:s\/)?([A-Za-z0-9_]{3,32})\/(\d{1,10})/;

function telegramPost(text) {
  const value = String(text || '').trim();
  const match = value.match(TELEGRAM_POST);
  if (!match) return '';
  if (match[1].toLowerCase() === 'c') return '';
  return match[1] + '/' + match[2];
}

/* ------------------------------------------------------------------ */
/* Telegram previews                                                   */
/* ------------------------------------------------------------------ */

// A Telegram print keeps the post's own preview image underneath the widget,
// so a blocked channel, a deleted post or a widget that never arrives still
// leaves the post on the wall instead of an empty dark frame. The image is
// downloaded into images/telegram/ once: the CDN link Telegram puts in the
// post page is signed and expires within the hour, so it cannot be hotlinked.
const TELEGRAM_DIR = path.join(ROOT, 'images', 'telegram');
const PREVIEW_TIMEOUT = 8000;
const PREVIEW_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';
// Telegram serves the still as a jpg; the other two are only here so a preview
// already on disk is found whatever the server answered that day.
const PREVIEW_EXT = ['.jpg', '.png', '.webp'];

const previewFile = (post, ext) =>
  `images/telegram/${post.replace(/[^A-Za-z0-9_-]+/g, '-')}${ext}`;

// One function fetches both the post page and its image. `family: 4` is why
// this is https.get rather than fetch: some Windows setups resolve t.me to an
// IPv6 address that is reset on the way out, while a browser hangs up and
// redials over IPv4 and gets through.
function httpsGet(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      family: 4,
      timeout: PREVIEW_TIMEOUT,
      headers: { 'user-agent': PREVIEW_UA, accept: '*/*' },
    }, (res) => {
      const next = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && next && redirects < 3) {
        res.resume();
        resolve(httpsGet(new URL(next, url).toString(), redirects + 1));
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        type: String(res.headers['content-type'] || ''),
        body: Buffer.concat(chunks),
      }));
    });
    req.on('timeout', () => req.destroy(new Error('telegram request timed out')));
    req.on('error', reject);
  });
}

// The post's photo (or video still) is the background image the embed page
// draws on the card, and it is hosted on Telegram's own CDN. Caption emoji use
// the same CSS but come from telegram.org, so the host is what tells them
// apart - no second request for the page's og:image, which is the same file.
function previewUrl(html) {
  const match = html.match(
    /background-image:\s*url\('(https:[^']*(?:telesco\.pe|telegram-cdn)[^']*)'\)/
  );
  return match ? match[1].replace(/&amp;/g, '&') : '';
}

// Returns { poster, gone }. gone means Telegram itself answered that the post
// is not there, so the print keeps its link instead of mounting a widget that
// could only draw an error page. A request that fails says nothing about the
// post: it just leaves the print with no preview.
async function fetchPreview(post) {
  // A preview already on disk means this post was fetched before: a rebuild
  // offline, or in CI, must not need the network to keep its print intact.
  const cached = PREVIEW_EXT
    .map((ext) => previewFile(post, ext))
    .find((rel) => fs.existsSync(path.join(ROOT, rel)));
  if (cached) return { poster: cached, gone: false };

  try {
    const page = await httpsGet(`https://t.me/${post}?embed=1`);
    if (!page.ok) return { poster: '', gone: false };

    const html = page.body.toString('utf8');
    if (/tgme_widget_message_error/.test(html)) return { poster: '', gone: true };

    const src = previewUrl(html);
    if (!src) return { poster: '', gone: false };

    const image = await httpsGet(src);
    if (!image.ok || image.body.length < 512) return { poster: '', gone: false };

    const ext = /png/.test(image.type) ? '.png' : /webp/.test(image.type) ? '.webp' : '.jpg';
    const rel = previewFile(post, ext);
    await fsp.mkdir(TELEGRAM_DIR, { recursive: true });
    await fsp.writeFile(path.join(ROOT, rel), image.body);
    return { poster: rel, gone: false };
  } catch {
    // Offline, or Telegram did not answer: the print falls back to its link.
    return { poster: '', gone: false };
  }
}

// images/projects/<slug>/videos.txt — one video per line, either
//   https://youtu.be/VIDEOID
//   Title of the video | https://youtu.be/VIDEOID
//   Title of the clip  | clip.mp4 | 1080x1920
// Blank lines and lines starting with # are ignored, so the file can carry
// its own instructions at the top. The trailing WxH is optional: it is the
// clip's own pixel size, so a portrait clip gets a portrait print instead of
// being sliced into the 16:9 YouTube frame.
//
// A path to a clip that actually exists: either relative to the project folder
// (clip.mp4) or from the repository root (images/projects/<slug>/clip.mp4).
const CLIP_RE = /\.(mp4|m4v|webm|mov)$/i;

function localVideo(ref, folder) {
  const clean = ref.replace(/^["']|["']$/g, '').trim();
  if (!CLIP_RE.test(clean)) return '';

  const tries = path.isAbsolute(clean)
    ? [clean]
    : [path.resolve(folder, clean), path.resolve(ROOT, clean)];

  for (const abs of tries) {
    if (!abs.startsWith(ROOT) || !fs.existsSync(abs)) continue;
    if (!fs.statSync(abs).isFile()) continue;
    return path.relative(ROOT, abs).split(path.sep).join('/');
  }

  return '';
}

async function readVideos(folder) {
  for (const name of VIDEO_FILES) {
    let text;
    try {
      text = await fsp.readFile(path.join(folder, name), 'utf8');
    } catch {
      continue;
    }

    const videos = [];
    const seen = new Set();

    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;

      const parts = line.split('|').map((part) => part.trim());

      // A trailing 1080x1920 (or 1920x1080) is the clip's own pixel size.
      let size = null;
      if (parts.length > 1) {
        const last = parts[parts.length - 1];
        const match = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/i.exec(last);
        if (match) {
          size = { w: Number(match[1]), h: Number(match[2]) };
          parts.pop();
        }
      }

      const ref = parts.length > 1 ? parts.pop() : parts[0];
      const title = parts.join(' | ').trim();
      const id = youtubeId(ref) || youtubeId(line);

      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
        videos.push({ id, title });
        continue;
      }

      const post = telegramPost(ref) || telegramPost(line);
      if (post) {
        if (seen.has(post)) continue;
        seen.add(post);
        videos.push({ telegram: post, title, width: size ? size.w : 0, height: size ? size.h : 0 });
        continue;
      }

      // A file in the project folder plays from disk, so a clip can sit on the
      // wall beside the photographs without a YouTube upload.
      const file = localVideo(ref, folder);
      if (!file || seen.has(file)) continue;
      seen.add(file);
      videos.push({ file, title, width: size ? size.w : 0, height: size ? size.h : 0 });
    }

    return videos;
  }

  return [];
}

async function listImages(dir) {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && IMAGE_RE.test(e.name) && !e.name.startsWith('.'))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// Photos keep their own resolution, but a 590px-wide phone screenshot would
// read as a speck next to a 4096px photo. Lift small files to a usable
// footprint; never enlarge by more than maxPhotoUpscale and never shrink.
function displaySize(size, cfg) {
  const floor = Number(cfg.minPhotoEdge) || 0;
  const cap = Number(cfg.maxPhotoUpscale) || 1;
  const long = Math.max(size.w, size.h);

  if (!floor || long >= floor) return { w: size.w, h: size.h, factor: 1 };

  const factor = Math.min(floor / long, cap);
  if (factor <= 1.001) return { w: size.w, h: size.h, factor: 1 };

  return {
    w: Math.round(size.w * factor),
    h: Math.round(size.h * factor),
    factor,
  };
}

// tools/build-responsive.mjs writes images/derived/... variants. Record the
// ones that exist so the page can offer them, rather than making the browser
// request candidates that were never built.
const DERIVED_WIDTHS = [400, 800, 1600];

function srcsetFor(src) {
  if (!/\.(jpe?g|png|webp)$/i.test(src)) return '';
  const base = src
    .replace(/^images\//, 'images/derived/')
    .replace(/\.(jpe?g|png|webp)$/i, '');
  const candidates = [];
  for (const width of DERIVED_WIDTHS) {
    const candidate = `${base}-${width}.jpg`;
    if (!fs.existsSync(path.join(ROOT, candidate))) continue;
    candidates.push(`${encodeURI(candidate)} ${width}w`);
  }
  return candidates.join(', ');
}

function titleFromSlug(slug) {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

async function collectProjects(meta, cfg) {
  const metaBySlug = new Map();
  for (const project of meta) {
    if (project && typeof project.slug === 'string') metaBySlug.set(project.slug, project);
  }

  const folders = [];
  const folderSeen = new Set();
  for (const base of PROJECTS_DIRS) {
    for (const name of await listFolders(base)) {
      if (folderSeen.has(name)) continue;
      folderSeen.add(name);
      folders.push(name);
    }
  }
  const slugs = [];
  const seen = new Set();

  for (const project of meta) {
    if (!project || !project.slug || seen.has(project.slug)) continue;
    seen.add(project.slug);
    slugs.push(project.slug);
  }
  for (const folder of folders.sort()) {
    if (seen.has(folder)) continue;
    seen.add(folder);
    slugs.push(folder);
  }

  const projects = [];
  let enlarged = 0;
  let dated = 0;
  let captioned = 0;

  for (const slug of slugs) {
    const folder = await projectFolder(slug);
    const sidecar = await readJson(path.join(folder, 'project.json'));
    const captions = (sidecar && sidecar.captions) || {};

    // A folder with no entry in data/projects.json is not a project page:
    // it is a photo set that belongs to a page which already exists (Avani
    // AgroTech lives on startup.html). Its project.json can name it and point
    // its prints at that page.
    const site = (sidecar && sidecar.site) || {};

    const info = metaBySlug.get(slug) || {
      slug,
      id: 0,
      title: site.title || titleFromSlug(slug),
      shortTitle: site.shortTitle || site.title || titleFromSlug(slug),
      start: site.start || null,
      end: site.end || null,
      href: site.href || '',
    };

    // An explicit `images` list in data/projects.json sets the running order,
    // because the project page uses the same list; files dropped into the
    // folder later are appended in filename order.
    const explicit = [];
    for (const src of info.images || []) {
      if (typeof src !== 'string' || !IMAGE_RE.test(src)) continue;
      const normalized = src.replace(/\\/g, '/');
      if (explicit.includes(normalized)) continue;
      if (fs.existsSync(path.join(ROOT, normalized))) explicit.push(normalized);
    }

    const diskImages = [];
    for (const base of PROJECTS_DIRS) {
      for (const name of await listImages(path.join(base, slug))) {
        const rel = path.relative(ROOT, path.join(base, slug, name)).split(path.sep).join('/');
        if (!diskImages.includes(rel)) diskImages.push(rel);
      }
    }

    const sources = explicit.concat(
      diskImages
        .filter((src) => !explicit.includes(src))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    );

    const images = [];
    for (const src of sources) {
      const natural = await readImageSize(path.join(ROOT, src));
      if (!natural) {
        console.warn(`[gallery] skipped unreadable image: ${src}`);
        continue;
      }
      const shown = displaySize(natural, cfg);
      const frame = frameOf(shown.w, shown.h, cfg.frame || FRAME);
      const caption = await resolveMeta(path.basename(src), path.join(ROOT, src), captions);

      if (shown.factor > 1.001) enlarged++;
      if (caption.date) dated++;
      if (caption.text) captioned++;

      images.push({
        src,
        w: frame.W,
        h: frame.H,
        pw: shown.w,
        ph: shown.h,
        side: frame.side,
        bottom: frame.bottom,
        srcset: srcsetFor(src),
        text: caption.text,
        date: caption.date,
      });
    }

    // Videos are prints too, but the picture is always exactly 16:9 - the
    // YouTube ratio - and the bezel around it is even on all four sides, so
    // the player fills its screen with no letterboxing.
    const videoEdge = Math.round(Number(cfg.videoEdge) || Number(cfg.minPhotoEdge) || 4000);
    const videoW = videoEdge;
    const videoH = Math.round(videoEdge * (9 / 16));
    const frameCfg = cfg.frame || FRAME;
    const videoSide = Math.round(Math.max(frameCfg.minSide, videoW * frameCfg.sideRatio));
    const videoFrame = {
      side: videoSide,
      top: videoSide,
      bottom: videoSide,
      W: videoW + videoSide * 2,
      H: videoH + videoSide * 2,
    };

    for (const video of await readVideos(folder)) {
      const fromFile = Boolean(video.file);
      const isTelegram = Boolean(video.telegram);

      // The post's own preview, downloaded once, so this print still shows
      // something when the widget cannot.
      const preview = isTelegram ? await fetchPreview(video.telegram) : null;
      if (preview && preview.gone) {
        console.warn(`[gallery] telegram post not found: ${video.telegram}`);
      } else if (preview && !preview.poster) {
        console.warn(`[gallery] no preview for ${video.telegram}; the print will offer the link only`);
      }

      // YouTube and Telegram prints are 16:9 unless videos.txt declares a
      // size. A clip from disk keeps its own shape, so a portrait clip is not
      // sliced into a landscape frame.
      let boxW = videoW;
      let boxH = videoH;

      if (fromFile || isTelegram) {
        const aspect = video.width && video.height ? video.width / video.height : 16 / 9;
        if (aspect >= 1) {
          boxW = videoW;
          boxH = Math.round(videoW / aspect);
        } else {
          boxH = videoW;
          boxW = Math.round(videoW * aspect);
        }
      }

      // A clip from disk and a Telegram post wear the same polaroid frame as
      // the photographs, so they sit in the wall as one more print; the YouTube
      // prints keep their even bezel instead.
      const box = fromFile || isTelegram ? frameOf(boxW, boxH, frameCfg) : videoFrame;

      images.push({
        kind: fromFile ? 'clip' : (isTelegram ? 'telegram' : 'video'),
        videoId: video.id || '',
        telegram: video.telegram || '',
        src: fromFile ? video.file : (isTelegram ? `telegram:${video.telegram}` : `video:${video.id}`),
        w: box.W,
        h: box.H,
        pw: boxW,
        ph: boxH,
        side: box.side,
        bottom: box.bottom,
        srcset: '',
        text: video.title,
        date: '',
        poster: preview ? preview.poster : '',
        gone: Boolean(preview && preview.gone),
      });
    }

    if (!explicit.length) {
      images.sort((a, b) => a.src.localeCompare(b.src, 'en', { numeric: true }));
    }

    if (!images.length) continue;
    projects.push({ ...info, images });
  }

  collectProjects.enlarged = enlarged;
  collectProjects.dated = dated;
  collectProjects.captioned = captioned;
  return projects;
}

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

async function build() {
  const started = Date.now();
  const cfg = loadConfig();
  const meta = await readProjectMeta();
  const previous = await readJson(OUTPUT);
  const projects = await collectProjects(meta, cfg);

  const layout = layoutGallery(projects, previous, cfg);
  const model = {
    version: 1,
    layoutVersion: LAYOUT_VERSION,
    generatedAt: new Date().toISOString(),
    ...layout,
  };

  await fsp.mkdir(DATA_DIR, { recursive: true });

  // generatedAt changes on every run; keep the previous value when nothing
  // else moved so a no-op build does not dirty the working tree (CI runs
  // this and then checks that generated files are committed).
  const strip = (value) => value && JSON.stringify({ ...value, generatedAt: undefined });
  if (previous && strip(previous) === strip(model)) {
    model.generatedAt = previous.generatedAt;
  } else {
    const tmp = OUTPUT + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(model, null, 2) + '\n');
    await fsp.rename(tmp, OUTPUT);
  }

  const total = model.projects.reduce((sum, p) => sum + p.images.length, 0);
  const videos = model.projects.reduce(
    (sum, p) => sum + p.images.filter((img) => img.kind === 'video' || img.kind === 'telegram').length,
    0
  );
  const photos = total - videos;
  const ms = Date.now() - started;
  const enlarged = collectProjects.enlarged || 0;
  const dated = collectProjects.dated || 0;
  const captioned = collectProjects.captioned || 0;

  console.log(
    `[gallery] ${model.projects.length} circles · ${photos} photos` +
    (videos ? ` · ${videos} videos` : '') +
    (enlarged ? ` (${enlarged} lifted to ${cfg.minPhotoEdge}px)` : '') +
    ` · ${dated} dated · ${captioned} captioned` +
    ` · ${model.canvas.width}×${model.canvas.height} · ${ms}ms → data/gallery.json`
  );

  for (const project of model.projects) {
    const count = project.images.filter((img) => img.kind !== 'video' && img.kind !== 'telegram').length;
    const clips = project.images.length - count;
    console.log(
      `          ${project.slug.padEnd(24)} ${String(count).padStart(2)} photos` +
      (clips ? ` + ${clips} video` : '') +
      `  r=${project.radius}`
    );
  }

  const problems = verifyLayout(model, cfg);
  if (problems.length) {
    console.error(`[gallery] ${problems.length} layout problem(s):`);
    for (const problem of problems.slice(0, 8)) console.error(`          ${problem}`);
  } else {
    console.log('[gallery] check: no photo overlaps, no circle overlaps');
  }

  return model;
}

/* ------------------------------------------------------------------ */
/* Watch                                                               */
/* ------------------------------------------------------------------ */

function startWatching() {
  let timer = null;
  let running = false;
  let queued = false;

  const run = async () => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await build();
    } catch (err) {
      console.error('[gallery] build failed:', err);
    }
    running = false;
    if (queued) {
      queued = false;
      schedule();
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(run, 220);
  };

  const targets = [PROJECTS_DIR, path.join(DATA_DIR, 'projects.json')];
  let watching = 0;

  for (const target of targets) {
    try {
      fs.watch(target, { recursive: true }, schedule);
      watching++;
    } catch (err) {
      // Linux does not support recursive watching; watch each project folder.
      try {
        const folders = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(PROJECTS_DIR, e.name));
        for (const folder of folders) fs.watch(folder, schedule);
        watching += folders.length;
      } catch {
        console.warn(`[gallery] could not watch ${target}: ${err.message}`);
      }
    }
  }

  console.log(`[gallery] watching ${watching} location(s) - drop a photo in a folder to rebuild`);
}

build()
  .then(() => {
    if (watchMode) startWatching();
  })
  .catch((err) => {
    console.error('[gallery] ' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  });
