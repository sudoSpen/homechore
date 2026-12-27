// For someone locked out, on the server itself:  sudo docker compose exec homechore node src/reset.js USERNAME
import * as A from './accounts.js';
const u = A.byName(process.argv[2] || '');
if (!u) { console.error('No one has that username. People who can sign in: ' + (A.households().flatMap(h => A.usersIn(h.id).map(x => x.username)).join(', ') || 'nobody yet')); process.exit(1); }
console.log(`Open this within a day to choose a new password for ${u.username}:\n${(process.env.APP_URL || 'http://localhost:8090').replace(/\/$/, '')}/#join=${A.invite('reset', { user_id: u.id })}`); A.close();
