import { useEffect, useState } from 'react';
import { api, todayStr, useApp } from '../lib.js';
import '../holiday.css';

/* Christmas & New Year greeting at the top of the admin app during the season (seasonal.js). */

let seasonCache = null;
const loadSeason = () => (seasonCache ||= api('/season').catch(() => null));

/** A greeting at the top of every page during the season, for everyone. */
export function HolidayGreeting() {
  const { me } = useApp();
  const [season, setSeason] = useState(null);
  const day = todayStr();
  useEffect(() => {
    loadSeason().then(setSeason);
  }, []);
  if (!season?.active) return null;
  const md = day.slice(5);
  const christmas = md >= '06-01' && md <= '12-25';
  const nextYear = Number(day.slice(0, 4)) + (md >= '06-01' ? 1 : 0);
  const first = (me?.name || '').trim().split(/\s+/)[0];
  const title = christmas
    ? `Merry Christmas${first ? ', ' + first : ''}!`
    : md === '01-01'
      ? `Happy New Year ${nextYear}${first ? ', ' + first : ''}!`
      : `Happy New Year${first ? ', ' + first : ''}!`;
  const text = christmas
    ? md === '12-25'
      ? 'Wishing you and your family a joyful Christmas. Thank you for your hard work this year.'
      : 'The holiday rush is here. Thank you for all your work this year.'
    : md >= '12-26'
      ? `Getting ready for ${nextYear}. Thank you for everything this year.`
      : `Wishing you a great ${nextYear}. Let's make it our best year yet.`;
  return (
    <div className={`holiday-greeting ${christmas ? 'christmas' : 'newyear'}`} role="status">
      <span className="holiday-emoji" aria-hidden="true">
        {christmas ? '🎄' : '🎆'}
      </span>
      <div className="grow">
        <b>{title}</b>
        <small>{text}</small>
      </div>
    </div>
  );
}
