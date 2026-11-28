# Portfolio base

A static, dependency-free engineering portfolio: home page, project archive and
detail pages, a concurrent-project timeline, a skills matrix cross-linked to
projects, a journal, an interactive photo-wall gallery, and a contact page.

No framework, no bundler, no build step. Content lives in `data/*.json`; the
pages render it in the browser and can be deployed as-is to GitHub Pages.

This repository is the **base**: all personal content has been removed. Fill in
your own data and photos, and the whole site follows.

---

## 1. Quick start

```bash
# any static server works — the site fetches data/*.json at runtime
python -m http.server 8000
# or: npm run serve
```

Open <http://localhost:8000>.

Optional tooling (only needed for the generators):

```bash
npm install
```

---

## 2. Make it yours

| What | Where |
|---|---|
| Name, email, GitHub, LinkedIn, city, nav labels | `config/app.config.js` |
| Page titles, descriptions, social preview URLs | each `*.html` `<head>` |
| Projects | `data/projects.json` |
| Journal entries | `data/journal.json` |
| Skills matrix | `data/skills.json` |
| Education / awards ledger | `data/timeline.json` |
| Homepage curation | `data/home.json` |
| Photos | `images/projects/<slug>/` (see §4) |
| Site URL (canonical + og:url) | `config/app.config.js` → `SITE.url`, and the `<head>` of each page |

Search the repository for `YOUR-USERNAME`, `YOUR-HANDLE`, `Your Name`,
`you@example.com`, `Your University` and `20XX` — every placeholder uses one of
those, so a find-and-replace covers the site.

### What is not in this repository

`.gitignore` keeps the following out, on purpose:

- **secrets** — `.env*`, `*.key`, `*.pem`, `*-key.txt`, `secrets/`
- **media and assets** — the whole `images/` folder, plus `*.mp4`, `*.mov`,
  source files such as `*.psd` / `*.ai` / `*.blend`

Commit your photos separately (or accept that a photo-free clone renders with
placeholders). The only tracked artwork is `assets/placeholder.svg`, which the
home page and footer use until you drop your own images in.

---

## 3. Adding a project

`data/projects.json` is an array. A minimal entry:

```json
{
  "id": 1,
  "slug": "my-project",
  "title": "My Project — What It Does",
  "shortTitle": "My Project",
  "category": "Robotics",
  "start": "2026-01",
  "end": null,
  "status": "Active",
  "featured": true,
  "featuredRank": 1,
  "tags": ["Robotics", "Embedded"],
  "skills": ["STM32", "SolidWorks"],
  "summary": "One sentence that appears in the archive.",
  "monoSpec": "KEY SPEC // KEY SPEC // KEY SPEC",
  "image": "images/projects/my-project/cover.jpg",
  "specs": { "Label": "Value" },
  "milestones": [
    { "date": "2026-02", "type": "prototype", "label": "First prototype", "description": "What happened." }
  ],
  "problem": "The problem the build answers.",
  "architecture": "How it is put together.",
  "mechanical": "Mechanical design.",
  "electronicsFirmware": "Electronics and firmware.",
  "control": "Control approach.",
  "results": "What the measurements showed.",
  "buildLog": [{ "date": "2026-02-12", "entry": "What changed today." }],
  "repo": "https://github.com/YOUR-USERNAME/my-project",
  "links": [{ "label": "Repository", "url": "https://github.com/YOUR-USERNAME/my-project" }],
  "images": ["images/projects/my-project/cover.jpg"]
}
```

`featuredRank` (1 = most prominent) puts a project in the large alternating rows;
entries without it appear in the compact **Other projects** list. `end: null`
means ongoing and renders an open-ended bar on the timeline.

Then, if you want the crawlable per-project pages and share cards:

```bash
npm run pages     # writes project-<slug>.html and journal-<slug>.html
npm run cards     # writes images/og/*.jpg (needs project photos)
```

---

## 4. Photos and the gallery wall

Drop photographs into `images/projects/<slug>/` — `.jpg`, `.jpeg`, `.png`,
`.webp` or `.gif`. Originals are used at full resolution; nothing is resized or
re-encoded. Then:

```bash
npm run gallery        # build data/gallery.json once
npm run gallery:watch  # rebuild while you work
```

Each folder becomes a hand-drawn circle on `gallery.html`, packed with Polaroid
prints that never overlap. Captions and dates come from a sidecar
`project.json` in the same folder, from the filename (`2026-03-15__first-test.jpg`),
or from EXIF `DateTimeOriginal` — never from the file's modification time.

Packing knobs (`pad`, `density`, `candidates`, `jitter`, `maxRot`, `compact`,
`projectGap`, and per-circle `placement` / `shuffle` rules) live in
`config/app.config.js` under `GALLERY`.

Videos: add a `videos.txt` to a project folder, one per line —
`Title | https://youtube.com/watch?v=… | 1920x1080`, a local `clip.mp4`, or a
`https://t.me/channel/123` post. Keep `*.mp4` out of git (see `.gitignore`).

---

## 5. Journal

Entries in `data/journal.json` support `paragraph`, `heading`, `list`, `image`,
`image-grid`, `table`, `code`, `callout`, `quote`, `video`, `references` and
`divider` blocks. Only entries with `"status": "published"` render; the featured
note is the latest entry with `"featured": true`. `journal-entry.html?template=1`
previews every block type without publishing anything.

---

## 6. Deployment (GitHub Pages)

1. Create a repository and push this code.
2. **Settings → Pages → Deploy from a branch → `main` / root**.
3. Set `SITE.url` in `config/app.config.js` and the canonical/og URLs in the
   page heads to `https://YOUR-USERNAME.github.io/YOUR-REPO`.
4. Commit and push. `.nojekyll` is already present so folders are served as-is.

`npm run check` validates internal links, alt text, project image paths, gallery
markup, oversized images and share cards. Run it before you push.

---

## 7. Layout of the repository

```
index.html              home: about, bench, selected work, timeline, notes, skills, gallery, education
projects.html           filterable archive (featured rows + compact list)
project.html            detail template, rendered from ?slug=
timeline.html           concurrent-project Gantt + milestone ledger
skills.html             disciplines cross-linked to projects
journal.html            field-note index
journal-entry.html      article view, rendered from ?slug=
gallery.html            interactive photo wall
education.html          qualifications, training and coursework
contact.html            direct channels + contact form
404.html                not-found page
config/                 app.config.js (identity, nav, gallery knobs) + design tokens
data/                   projects, journal, skills, timeline, home, gallery + loaders
css/ styles/            the design system
modules/                one module per feature (header, footer, gallery, timeline, ...)
js/                     bootstrap and page glue
tools/                  gallery/layout generators, page prerender, image scripts, site check
assets/                 placeholder.svg
```

---

## 8. License

The code is yours to use and modify. If you publish a site built from it, a link
back is welcome but not required.
