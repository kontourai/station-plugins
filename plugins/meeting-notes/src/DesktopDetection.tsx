import { useNavigation, useToast } from '@kontourai/station-sdk';
import {
  changeDesktopAlerts,
  startDesktopWatch,
  stopDesktopWatch,
  useDesktopWatch,
} from './desktopWatch';
import { Icon } from './MeetingVisuals';

export function DesktopToggle({ disabled }: { disabled: boolean }) {
  const state = useDesktopWatch();
  const toast = useToast();
  const { pathname, navigate } = useNavigation();
  return (
    <label className="mn-switch">
      <input
        type="checkbox"
        checked={state.status !== 'off'}
        disabled={disabled && state.status === 'off'}
        onChange={(event) => {
          if (event.target.checked)
            void startDesktopWatch(toast, () => {
              if (pathname.startsWith('/boards/'))
                navigate(pathname, { tab: 'capture' });
              else navigate(pathname);
            });
          else stopDesktopWatch();
        }}
      />
      Watch for meetings
    </label>
  );
}

export function DesktopDetection() {
  const { status, system, snoozed, error } = useDesktopWatch();
  return (
    <div className="mn-device-watch">
      <div className="mn-option">
        <Icon name="call" />
        <div>
          <strong role="status">
            {status === 'starting'
              ? 'Allow activity access on this device'
              : status === 'watching'
                ? snoozed
                  ? 'Reminders paused for 30 minutes'
                  : 'Watching on this device'
                : 'Desktop reminders · Preview'}
          </strong>
          <small>
            {status === 'watching'
              ? 'Works across Station while the app runs. Detects mic use only. Recording stays off until you start it.'
              : 'Turn on Watch for meetings to get a reminder when a browser or calling app uses your mic. No extension needed.'}
          </small>
        </div>
      </div>
      {status === 'watching' && (
        <label className="mn-switch">
          <input
            type="checkbox"
            checked={system}
            onChange={(e) => void changeDesktopAlerts(e.target.checked)}
          />
          System notifications
        </label>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
