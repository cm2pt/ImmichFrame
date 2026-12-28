---
sidebar_position: 3
---

# 🛠️ Admin UI

ImmichFrame ships with a built-in admin interface at **`/admin`** where every setting —
display options, weather, calendars, and your Immich accounts — can be edited from the
browser. Changes are applied **live**, without restarting the container. That does not
apply when settings come from a config file
([declarative file config](./configuration.md#declarative-file-config)): `/admin` only
explains that, and edits apply on restart.

## What's on each page

| Page | What it does |
| --- | --- |
| **Photos** | Your Immich accounts: server address, API key or key file, and an optional name. A new account's connection is checked when you add it; if that fails, the page says why, with *Try Again* and *Add Anyway*. For each account, choose what to *include* (favorites, every photo in an album, memories, albums, people, tags), what to *never show* (albums, people, tags), and how to *narrow it down* (date taken, minimum rating, videos, archived). Albums, people and tags are ticked in a list you can search, and the page shows how many photos the current choices match. An album that's deleted in Immich, or no longer shared with the account, stops that account's photos until you take it off the list: the page says so. With nothing chosen, the frame shows the whole library; with only memories on, it shows just those. *Up next* shows a sample from the frame's real pool (in the ordered slideshows, the next photos in the list), so screenshots or receipts that slip in are easy to spot. |
| **Slideshow & Look** | A live *Preview* (*Larger* fills the screen with it), then the slideshow's order (random, shuffle with each photo once, oldest or newest first) and timing, layout, photo size and full resolution, movement, what appears on the photo (clock, date taken, place, people with their ages…), text and colors, language, weather and calendars (today only, or up to a month ahead). Date and clock formats are picked from examples, with a *Custom* option for any [date-fns pattern](https://date-fns.org/docs/format). |
| **Screens** | Every device that has shown the frame, with when it was last seen; rename or forget one from its ⋯ menu. *Add a Screen* gives per-device steps, the address and secret with copy buttons, and a QR code that opens the frame already signed in. |
| **Privacy & Security** | The frame secret, which every screen needs once it's set, and the admin password. |
| **History & Backup** | Every save with what it changed, and a way back to any earlier version. *Clear History…* deletes the earlier versions, with the keys and passwords in them. *Backup* exports all settings as one file, or restores one; keys and passwords are left out (`saved-key:…` only says which key it was), but calendar links stay in, so keep it private. |
| **Advanced** | Keeping images on disk, how often albums and people are refreshed, and the webhook. |

Type in **Search** at the top of the sidebar (or of the list on a phone) to jump straight to
any setting. On a phone, the admin opens on a list of the pages, like the Settings app.

Changes save by themselves a moment after you make them. *Saved* appears with an **Undo**
button; ⌘Z / Ctrl+Z steps back further, through the changes made since you opened the page.
When a change can't be saved, a bar says why and can go back to the saved settings. If another
device changed the same setting in the meantime, the page asks whose to keep. **Lock** signs
you out on this device.

A screen appears under *Screens* once it sends a `clientIdentifier` (every web client does;
set a readable one with `?client=Living%20room`, and the screen is listed by that name until
you rename it). When a frame secret is set, only requests with the right secret are recorded.
A screen that asks with a wrong secret, or none, is listed under *Turned away* instead (kept in
memory for a week), so a device left with an old secret after you change it is easy to find. It
leaves the list once it connects with the right one.
Up to 200 screens are remembered; after that, a new one takes the place of the one not seen
for longest (screens you named go last).

In every order but *Random*, all screens share one list: each photo shows on one screen, so
several screens each show only some of them.

Saved settings, also which photos to show, reach screens showing the web frame within a
minute: each checks the frame's settings every 60 seconds and reloads when they change.

## Enabling the admin UI

The admin UI is protected by a dedicated admin password. Which screen `/admin` shows
depends on the state of your instance:

| State        | When                                                                 | What you see                                                       |
| ------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Setup**    | Fresh install: no admin password anywhere and nothing configured yet | An anonymous onboarding screen where you choose the admin password |
| **Login**    | An admin password exists (environment variable or database)          | The password prompt                                                |
| **Disabled** | The instance is already configured but has no admin password         | A notice — onboarding stays shut so nobody can claim your instance |
| **File**     | `IMMICHFRAME_CONFIG_SOURCE=file`                                     | A notice — settings come from the config file and cannot be edited |

So on a brand-new instance you do **not** need to set anything: open `/admin` and pick a
password. To choose it up front instead — or to open the admin UI on an instance that is
already configured — set the `IMMICHFRAME_ADMIN_PASSWORD` environment variable:

```yaml title="docker-compose.yml"
services:
  immichframe:
    image: ghcr.io/cm2pt/immichframe:latest
    environment:
      IMMICHFRAME_ADMIN_PASSWORD: your-secret-password
    volumes:
      - ./config:/app/Config
```

Once you are logged in, you can change the password under **Privacy & Security** (the
`AdminPassword` setting). The environment variable **always wins** over a
password stored in the database — if you ever lock yourself out by saving a wrong password,
set `IMMICHFRAME_ADMIN_PASSWORD` and run `docker compose up -d` to regain access (a plain
restart doesn't pick up the change). It does not open the admin UI when `IMMICHFRAME_CONFIG_SOURCE=file`.

After five wrong admin passwords in a row, ImmichFrame makes the next try wait: 5 seconds
at first, doubling up to a minute, counted per address. Behind a reverse proxy the address
is the proxy's, so everyone coming through it shares that count: a wrong guess elsewhere can
make you wait too. A right password, or a quarter of an hour without a wrong one, starts
the count afresh.

**Caution:** A saved API key is never sent back to the browser, and ImmichFrame uses it only with the
server address it was saved for. A key you type, the frame secret and the admin password do
travel in plain text. Run ImmichFrame behind HTTPS (e.g. a reverse proxy) if it is reachable
from outside your trusted network.

## Where settings are stored

Settings edited in the admin UI are stored in a SQLite database (`immichframe.db`) inside
the config directory (`/app/Config` in Docker). This makes the config directory the one
place to persist:

- Mount `/app/Config` as a **writable** volume, otherwise saving settings fails.
  This does not apply when
  [`IMMICHFRAME_CONFIG_SOURCE=file`](./configuration.md#declarative-file-config) is set —
  a read-only mount works in that mode.
  The container runs as uid `1000`, so a bind-mounted host directory has to belong to it:
  `chown -R 1000:1000 /path/to/config`. If it does not, the container stops at startup with
  `Cannot open the settings database in '/app/Config'`.
- **The database is the source of truth** unless
  [`IMMICHFRAME_CONFIG_SOURCE=file`](./configuration.md#declarative-file-config) is set.
  On the very first start, an existing `Settings.json`, `Settings.yml` or `Settings.yaml`
  is imported into the database once. After that, changes to that file are ignored (a log
  line reminds you of this at startup) and points at the file-mode variable if you want the
  file to stay in charge. Configuration from environment variables is **not** imported —
  accounts and display settings that used to be set through the environment have to be
  migrated by hand.
- Back up the config directory to keep your settings.

## Zero-configuration start

ImmichFrame now also starts **without any configuration**: the frame's address opens a
welcome page, and you can do the entire initial setup — including adding your first Immich
account — in the browser.

Related change: the container no longer exits when an Immich server is unreachable or
incompatible at startup. It logs a critical warning instead, so you can fix the account
settings via the admin UI. In file mode the log tells you to fix the config file and restart.

## Applying changes

With [`IMMICHFRAME_CONFIG_SOURCE=file`](./configuration.md#declarative-file-config), none of
the below applies: edit the config file and restart.

- **Display settings** (interval, layout, clock, …) are served live; screens showing the web
  frame pick them up within a minute.
- **Account changes** rebuild the asset pipeline in the background — no restart needed.
- **Weather and calendar** changes take effect within ~15 minutes (internal caches).
- The connection is checked when you add an account, change its address or key, or open
  **Photos**. If it fails, the account's page says why. It also says so when your Immich is
  newer than this version of ImmichFrame was made for; the frame keeps working as far as it can.
- A **key file** set here must be in the config directory or in `/run/secrets` (Docker
  secrets). One an account already uses keeps working wherever it is.
- The last 200 versions are kept, and **History & Backup** can go back to any of them. That
  never changes the admin password; **Undo** right after changing the password does.

The album, people and tag pickers use the account's API key. A key with only the
[permissions ImmichFrame needs](./configuration.md#api-key-permissions) is enough;
`user.read` is the one that labels each account with its Immich user name.
