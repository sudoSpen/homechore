// The household's chores from their old app, with people as A and B. The app asks once who is who.
// [title, picture, points, repeat, every, weekday, next due, person]
export const PACK = 1; // raise this after adding chores below, and the app offers the new ones
export default [
  ['Mopping', '🪣', 4, 'weeks', 2, 6, '2027-01-09', 'A'],
  ['Storage Cleaning', '📦', 4, 'months', 3, null, '2027-01-09', 'B'],
  ['Wipe Down Fridge & Freezer', '🧊', 2, 'weeks', 2, 6, '2027-01-09', 'A'],
  ['Clean Behind Oven & Fridge', '🧽', 4, 'months', 6, null, '2027-01-09', 'A'],
  ['Clean Pantry', '🥫', 2, 'months', 2, null, '2027-01-09', 'B'],
  ['Clean Guest Room', '🛏️', 4, 'months', 3, null, '2027-01-09', 'B'],
  ['Office Deep Clean', '🖥️', 4, 'months', 6, null, '2027-01-09', 'A'],
  ['Clean Fan & Filter', '🌀', 2, 'months', 3, null, '2027-01-09', 'A'],
  ['Clean Airfryer', '🍟', 2, 'weeks', 6, 6, '2027-01-09', 'A'],
  ['Clean Window', '🪟', 2, 'months', 3, null, '2027-01-09', 'A'],
  ['Clean All Blinds', '🪟', 2, 'months', 3, null, '2027-01-09', 'B'],
  ['Clean Cat Bowls & Water', '🐱', 2, 'weeks', 4, 6, '2027-01-09', 'A'],
  ['Organize & Restock Closet', '👕', 1, 'weeks', 6, 2, '2027-01-12', 'A'],
  ['Deep Dusting', '🪶', 4, 'weeks', 4, 6, '2027-01-23', 'A'],
  ['Cleaning Oven', '🍳', 2, 'weeks', 6, 6, '2027-01-30', 'B'],
  ['Swapping Closet', '🧥', 4, 'months', 6, null, '2027-05-01', 'B'],
  ['Clean Garage', '🚗', 4, 'months', 6, null, '2027-05-01', 'A'],
  ['Check Food Storage', '🥫', 4, 'months', 12, null, '2027-09-04', 'B']
];
