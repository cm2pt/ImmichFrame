# ImmichFrame, with guided settings

ImmichFrame shows your [Immich](https://immich.app) photos as a photo frame, on a tablet, a TV or an old phone.

> [!IMPORTANT]
> This is an **unofficial fork** of [ImmichFrame](https://github.com/immichFrame/ImmichFrame). It has everything the official version has, and its settings page guides you. The ImmichFrame team doesn't make or support it: if something is wrong with it, please [report it here](https://github.com/cm2pt/ImmichFrame/issues), not to them.

![The Slideshow & Look page: a live preview of the frame, with its settings below](design/demo/settings.png)

## What's different

- **Works with Immich 3.2 and newer, Immich 4 too.** The official version needs Immich 4 since 1.0.41.0.
- **Settings you can find.** `/admin` has a page each for photos, look, screens, privacy, history and backup, with a search and a live preview. You pick albums, people and tags from a list, and how dates look from examples. It works on a phone too.
- **Changes save by themselves**, with Undo, and a history you can go back in.
- **Photos in the order you like:** random, shuffled (each photo once), oldest first or newest first. Except with random, your screens share one list, so each shows part of it.
- **Leave out people and tags**, not only albums. (Memories can still show what you leave out.)
- **One account down doesn't stop the frame:** it goes on with the photos of the others.
- **Your screens in one place:** see each device that shows the frame, and add one with a QR code.
- **Small extras:** people's ages on photos, HEIC and RAW photos in full resolution, and calendar events up to a month ahead.

[What's on each settings page](docs/docs/getting-started/admin-ui.md)

## Install

You need [Immich](https://immich.app) 3.2 or newer, and Docker. Save this as `docker-compose.yml`:

```yaml
name: immichframe
services:
  immichframe:
    container_name: immichframe
    image: ghcr.io/cm2pt/immichframe:latest
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - settings:/app/Config
    environment:
      TZ: "Europe/Berlin" # your time zone
volumes:
  settings:
```

Start it with `docker compose up -d`, then open `http://YOUR-SERVER:8080/admin`. Choose a password and add your Immich account:

- **Server address:** the one you open Immich with on another device, like `http://192.168.1.20:2283`. `localhost` doesn't work here.
- **API key:** the page says where to make it, and which permissions it needs.

The frame itself is at `http://YOUR-SERVER:8080`.

## Coming from the official version

1. In your `docker-compose.yml`, change the image to `ghcr.io/cm2pt/immichframe:latest`.
2. Run `docker compose pull`, then `docker compose up -d`.

Your settings come along if the file has a line that ends in `:/app/Config`: that's the folder they are kept in. Without one, add the two `volumes` parts from *Install* and set things up again at `/admin`. The same goes for settings given as environment variables (`ImmichServerUrl`, `ApiKey`…), and for an old `Settings.json` without `General` and `Accounts` in it: since 1.0.38.0 the official version doesn't read them either.

Three settings mean something else here: with `Rating` at 0 or below you see every photo, not only rated ones, `ImagesUntilDate` includes that day, and `ImageFill` doesn't crop a portrait photo alone on a wide screen: it's shown whole, without zoom or pan.

If `/admin` says it's turned off, there is no admin password yet: add a line like `IMMICHFRAME_ADMIN_PASSWORD: "choose-a-password"` under `environment`, and run `docker compose up -d` again.

## Going back

Change the image back to the one you had, and run the same two commands. The official `latest` needs Immich 4; the last one for Immich 3 is `ghcr.io/immichframe/immichframe:v1.0.40.0` (3.3 or newer). Your settings stay, but three things are good to know:

- **Hidden photos can show again.** The official version can leave out albums, not people or tags. It doesn't know *In any album* either: if that's all you chose, it shows your whole library.
- **What only this fork has is ignored there, and gone once you save something there.** If you may come back, make a backup first, under *History & Backup*.
- **With a config file instead of the settings page** (`IMMICHFRAME_CONFIG_SOURCE=file`), the official version doesn't start while the file has a setting it doesn't know. Take these out first: `SlideshowOrder`, `CalendarDaysAhead`, `ShowPeopleAge`, `UseFullResolution`, and per account `Name`, `ShowAssetsInAlbums`, `ExcludedPeople`, `ExcludedTags`.

## Updates

`docker compose pull`, then `docker compose up -d`. A version is named after the official release it contains: 1.0.41.1 is the first one made from the official 1.0.41.0. The plan is to bring in each official release, but this is one person's spare time, so it can take a while.

## License

[GNU General Public License v3.0](LICENSE.txt), like the original. ImmichFrame is the work of [its team and contributors](https://github.com/immichFrame/ImmichFrame/graphs/contributors). This fork has been changed by [@cm2pt](https://github.com/cm2pt) since November 2026; the [difference to the official version](https://github.com/immichFrame/ImmichFrame/compare/main...cm2pt:ImmichFrame:main) is public.

More about ImmichFrame itself, with a demo: [the official README](https://github.com/immichFrame/ImmichFrame#readme). ImmichFrame isn't affiliated with [Immich](https://github.com/immich-app/immich); big thanks to the Immich team for an awesome tool.
