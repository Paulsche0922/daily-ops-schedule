import { parseTimeInput } from '../utils/unified';

export function TimeChoices({ label, value, onChange }: {
  label: string; value: string; onChange: (time: string) => void;
}) {
  const current = parseTimeInput(value);
  return (
    <div role="group" aria-label={label + '快速選取'} className="time-choices">
      {['08:00', '10:00', '13:30', '15:00'].map(time => (
        <button type="button" key={time} aria-pressed={current.hhmm === time.replace(':', '')}
          onClick={() => onChange(time.replace(':', ''))}>{time}</button>
      ))}
    </div>
  );
}
