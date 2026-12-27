# HomeChore

A home organization app for two (or more): chores with turns, points and a proper celebration, a lunch and dinner plan, recipes imported from the web, and shopping lists by store and section. It runs on your own server and installs to an iPhone's Home Screen.

## Install or update

    ./install.sh

If the newest version is already running, it says so and stops. `./install.sh --force` rebuilds anyway.

It builds the container, keeps your data, and serves the app on `127.0.0.1:8090`. Tailscale Serve carries it to your devices over HTTPS.

## Security

There are no passwords. Anyone on your Tailscale network can open the app and pick a person, so don't expose port 8090 to the internet without a login in front of it.

## Data and backups

Everything is in `data/`: the database, recipe photos, and `data/backups/` (nightly database copies, last 14 days). `data/` is not in git. The backups are on the same disk, so copy them elsewhere now and then. Database copies don't include recipe photos; those are in `data/images/`.

To restore:

    sudo docker compose stop
    sudo rm -f data/homechore.db-wal data/homechore.db-shm
    sudo cp data/backups/homechore-YYYY-MM-DD.db data/homechore.db
    sudo chown 1000:1000 data/homechore.db
    sudo docker compose start

## Code

- `src/server.js`: routes, reminders, nightly backup
- `src/chores.js`: when a chore comes back and whose turn it is
- `src/food.js`: reading ingredients, adding amounts, store sections
- `src/suggest.js`: meal suggestions
- `src/value.js`: what a recipe costs and how healthy it is, with the starting price table
- `src/tags.js`: what a recipe is (full meal, side, salad and so on) and which ones count as meals
- `src/starter-recipes.js`: the notes list and snacks loaded once into a new library
- `src/importer.js`: recipe import
- `public/`: the app itself, plain HTML, CSS and JavaScript with no build step

Run it locally with Node 22.13 or newer: `npm install && npm start`. Run the tests with `npm test`, and the browser walkthrough with `python3 test/walk.py` (needs Playwright and Pillow).

Database changes go in `src/db.js` as `addColumn` calls or `CREATE TABLE IF NOT EXISTS`, so existing homes upgrade on their own.

## Copies on a separate drive

`install.sh` looks for a connected My Book and copies everything to a `HomeChore Backups` folder on it each night. Run `./backup-drive.sh setup /path/to/drive` to choose another drive, `./backup-drive.sh run` to copy now, or `./backup-drive.sh off` to stop.

To restore, stop the app with `sudo docker compose down`, copy the newest `homechore-<date>.db` over `data/homechore.db` and the `images` folder into `data/images`, delete `data/homechore.db-wal` and `data/homechore.db-shm` if they exist, then run `./install.sh`.
