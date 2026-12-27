# Working on HomeChore

- The app version lives in `VERSION`. Leave `version` in `package.json` alone: changing it makes the home server download every dependency again on each update.
- Raise the cache name in `public/sw.js` when anything in `public/` changes.
- Run `npm test` and `python3 test/walk.py` before pushing, and look at the screenshots.
- After changing `backup-drive.sh`, also run `sudo bash test/backup-drive.sh`.
- After changing `install.sh`, also run `bash test/install.sh`.
- Database changes must upgrade existing homes. See the top of `src/db.js`.
- Never commit addresses, tokens, photos or anything from `data/`.
