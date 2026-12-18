# OKRAFANS 🌱

Nikki BreAnne's fan club (an OnlyFans parody, on purpose) — built with **Jekyll** and hosted on **GitHub Pages**.

## Add a new meme

1. Drop the image into `assets/memes/`. **A GIF?** Don't commit it. Convert it to a
   looping muted MP4 plus a poster frame first. It comes out about 95% smaller and
   looks the same. The exact `ffmpeg` commands are at the top of `_data/memes.yml`.
2. Add an entry to `_data/memes.yml` (newest dates show first):

   ```yaml
   - image: assets/memes/my-new-meme.jpg
     caption: a short campy caption
     stream: which stream it's from
     date: 2026-06-14          # YYYY-MM-DD

   - video: assets/memes/my-clip.mp4   # a converted GIF
     image: assets/memes/my-clip.jpg   # its poster frame
     caption: …
   ```
3. Commit & push. GitHub Pages rebuilds automatically.

Wall clips play only while they are on screen, and never for visitors who have
asked their device to reduce motion.

## Links

Nikki's links (the home page's "The Links" section, the acting reel and the
footer socials) live in `_data/links.yml`. Add only links she publishes herself,
from her Twitch panels or Nightbot commands.

## Project layout

| Path | What it is |
|------|------------|
| `_layouts/default.html` | The Noir shell every page uses: nav, live status, footer |
| `index.html` | Home: hero, meme wall, fan club, about, links |
| `_data/memes.yml` · `_data/links.yml` | Meme wall content · Nikki's links |
| `assets/css/style.css` | All the styling. Noir base first, then each page's components |
| `assets/img/nikki-*.{png,jpg}` | Official photos, from Nikki's own Twitch banner and panel |
| `_includes/*.html` | Page bodies (fun facts, JIF captioner, commands, to-do, retired game pages) |
| `docs/` | Design / implementation docs; excluded from the built site |

The palette is black and gold (Nikki's favourites). Colours are CSS variables at
the top of `style.css`, so change them there rather than hard-coding a hex.

The live status comes from the bot's public `config/live` flag. When she is
live, the nav button and the home hero say so.

## Retired pages

The raid game and the OKRAMARKET are switched off in chat (`!kfeature`). Their
pages stay up with a "Resting for now" banner (the `retired:` front-matter key)
and are not linked from the nav.

## The poll

The OKRAMARKET poll stores votes in a Firebase Realtime Database. To run a
**new** question, change `POLL_ID` in `_includes/poll.html` to a fresh name
(e.g. `"requiem"` → `"next-game"`) and update the `.pollQuestion` text. The
database security rules allow any `polls/<id>` path, so new polls start at 0/0
automatically.

## Reverting the redesign

The site before the black-and-gold redesign is tagged **`pre-noir`**.

- **Undo the whole redesign:** revert its merge commit on `master` through a PR
  (GitHub's "Revert" button on the merged PR does this). The retired-pages change
  merged in the same PR, so it comes back out too.
- **Bring back one piece:** check that file out from the tag on a branch, e.g.
  `git checkout pre-noir -- assets/css/style.css`, then open a PR.
- **Just look at the old site:** `git checkout pre-noir && bundle exec jekyll serve`.

The old GIF memes are in the tag's history, so nothing was lost by converting
them to video.

## Local preview

```sh
bundle install
bundle exec jekyll serve
```

Then open <http://localhost:4000>.
