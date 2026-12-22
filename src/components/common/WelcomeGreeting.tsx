import { getWelcomeCelebrations } from '../../../shared/birthday';
import type { DashboardGreeting } from '../../../shared/scheduledGreetings';
import './welcomeGreeting.css';

export function WelcomeGreeting({ birthday, joiningDate, greetings = [] }: {
  birthday?: string | null;
  joiningDate?: string | null;
  greetings?: DashboardGreeting[];
}) {
  const celebrations = getWelcomeCelebrations(birthday, joiningDate);
  const personalCelebration = celebrations.birthday || celebrations.anniversaryYears > 0;
  if (!personalCelebration && !greetings.length) {
    return <p className="text-sm text-teal-100">Welcome back</p>;
  }

  return (
    <>
      {(personalCelebration || greetings.some((greeting) => greeting.animate)) && <div aria-hidden="true" className="welcome-celebration pointer-events-none absolute inset-0 overflow-hidden">
        <span>🎈</span><span>🎊</span><span>🎈</span><span>🎉</span><span>🎈</span>
      </div>}
      <div className="welcome-greeting relative space-y-1 text-sm font-bold leading-snug sm:text-base">
        {celebrations.birthday && <p>Happy Birthday! 🎉</p>}
        {celebrations.anniversaryYears > 0 && (
          <p>Happy Work Anniversary! · {celebrations.anniversaryYears} {celebrations.anniversaryYears === 1 ? 'year' : 'years'}</p>
        )}
        {greetings.map(({ id, message }) => <p key={id}>{message}</p>)}
      </div>
    </>
  );
}
