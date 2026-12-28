# Working on HomeChore

- The app version lives in `VERSION`. Leave `version` in `package.json` alone: changing it makes the home server download every dependency again on each update.
- Raise the cache name in `public/sw.js` when anything in `public/` changes.
- Run `npm test` and `python3 test/walk.py` before pushing, and look at the screenshots.
- After changing `backup-drive.sh`, also run `sudo bash test/backup-drive.sh`.
- After changing `install.sh`, also run `bash test/install.sh`.
- Database changes must upgrade existing homes. See the top of `src/db.js`.
- Never commit addresses, tokens, photos or anything from `data/`.
- Everything about signing in lives in `src/main.js` and `src/accounts.js`. A household (`src/server.js`) only trusts who `main.js` says is asking. Never add a way for one household to name another.
- Also run `python3 test/accounts.py` before pushing: the sign-in, invite and household screens in a browser.
- Each household uses about 35 MB of memory. `MOST` in `src/main.js` and `mem_limit` in `docker-compose.yml` go together.
- Phones open with a copy of the state saved by an older version. When the app starts using a new field, give it a default at the start of `public/app.js` (under "start"). `test/accounts.py` checks that a missing field never stops the app from opening.
