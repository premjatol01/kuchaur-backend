/** Restaurants bill and report by the Indian day, whatever time zone the server runs in. */
const OFFSET = 330 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const shifted = (date) => new Date(new Date(date).getTime() + OFFSET);

/** "2026-12-31" for the Indian calendar day of `date`. */
const dayKey = (date = new Date()) => shifted(date).toISOString().slice(0, 10);
const startOfDay = (date = new Date()) => new Date(`${dayKey(date)}T00:00:00+05:30`);
const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY);
const weekday = (date = new Date()) => WEEKDAYS[shifted(date).getUTCDay()];
const hour = (date = new Date()) => shifted(date).getUTCHours();

/** "26-27" for any day from 1 April 2026 to 31 March 2027. */
const financialYear = (date = new Date()) => {
  const [year, month] = dayKey(date).split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
};

module.exports = { DAY, dayKey, startOfDay, addDays, weekday, hour, financialYear };
