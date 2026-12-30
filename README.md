# HomeChore

A home organization app for two (or more): chores with turns, points and a proper celebration, a lunch and dinner plan, recipes imported from the web, and shopping lists by store and section. It runs on your own server and installs to an iPhone's Home Screen.

## Install or update

    ./install.sh

If the newest version is already running, it says so and stops. `./install.sh --force` rebuilds anyway.

It builds the container, keeps your data, and serves the app on `127.0.0.1:8090`. Tailscale Serve carries it to your devices over HTTPS.

## Accounts and households

The first time 2.0 runs, `install.sh` shows a setup code. Open the app, type the code, and make the first account. That person runs this HomeChore: they can invite new households and send password reset links. Everyone else joins through an invite link from **Settings**, which works once.

Locked out? `sudo docker compose exec homechore node src/reset.js USERNAME` prints a link to choose a new password.

## Security

`src/main.js` is the only thing that answers on port 8090. It checks the sign-in, then passes each request to that person's household. Each household runs in its own thread with its own database, and who you are comes from your login, never from what the phone says. Passwords are stored as scrypt hashes, and sign-in tokens and invites as SHA-256 hashes. Guesses slow down after five tries.

Whoever runs the server can open any household's files on its disk. Keep port 8090 on Tailscale; this hasn't been reviewed for the open internet.

## Data and backups

Everything is in `data/`. The first household's database and photos are at the top, as they were in 1.x. Other households are in `data/households/<id>/`, laid out the same way. `data/accounts.db` holds the logins. Each has nightly copies in its `backups/` folder for 14 days, and `data/backups/before-2.0.db` is the home as 1.x left it. `data/` is not in git. The backups are on the same disk, so copy them elsewhere now and then. Database copies don't include recipe photos; those are in `data/images/`.

To restore:

    sudo docker compose stop
    sudo rm -f data/homechore.db-wal data/homechore.db-shm
    sudo cp data/backups/homechore-YYYY-MM-DD.db data/homechore.db
    sudo chown 1000:1000 data/homechore.db
    sudo docker compose start

## Code

- `src/main.js`: the front door: signing in, invites, and passing requests to the right household
- `src/accounts.js`: logins, sessions, invites and the list of households
- `src/server.js`: one household's routes, reminders and nightly backup
- `public/due.js`: when a chore comes back and whose turn it is, shared by the server and by phones that are offline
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

To restore, stop the app with `sudo docker compose down`, copy the newest `homechore-<date>.db` over `data/homechore.db` and the `images` folder into `data/images`, delete `data/homechore.db-wal` and `data/homechore.db-shm` if they exist, then run `./install.sh`. Logins are in `accounts-<date>.db` (restore as `data/accounts.db`), and other households are under `households/`.
