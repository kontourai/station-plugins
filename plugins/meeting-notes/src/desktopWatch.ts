import type { useToast } from '@kontourai/station-sdk';
import { useSyncExternalStore } from 'react';
import type { Call } from './detection';

// Structural subset for builds using the published 0.8 SDK. Older hosts omit
// the ports at activation and keep the existing browser path.
type Activity = { browser: boolean; communication: boolean };
interface Activation {
  apiBase?: string;
  audioActivity?: {
    watch(
      signal: AbortSignal,
      receive: (sample: Activity) => void,
    ): Promise<'denied' | 'unavailable' | 'stopped'>;
  };
  deviceNotifications?: {
    requestPermission(): Promise<boolean>;
    send(input: { title: string; body: string }): Promise<boolean>;
  };
}
interface State {
  supported: boolean;
  status: 'off' | 'starting' | 'watching';
  system: boolean;
  error?: string;
  call?: Call;
  quiet?: boolean;
  dismissed?: boolean;
  snoozed?: boolean;
}
const listeners = new Set<() => void>();
let host: Activation | undefined;
let state: State = { supported: false, status: 'off', system: false };
let session: AbortController | undefined;
let closeAlert: (() => void) | undefined;
let snoozeTimer: ReturnType<typeof setTimeout> | undefined;
let recording = false;
let alertRequest = 0;

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDesktopWatch() {
  return useSyncExternalStore(subscribe, () => state);
}
export function stopDesktopWatch(error?: string) {
  session?.abort();
  session = undefined;
  clearTimeout(snoozeTimer);
  closeAlert?.();
  closeAlert = undefined;
  update({
    status: 'off',
    system: false,
    error,
    call: undefined,
    quiet: false,
    dismissed: false,
    snoozed: false,
  });
}
export function activate(context: Activation) {
  host = context;
  update({ supported: !!context.audioActivity });
  return () => {
    if (host !== context) return;
    host = undefined;
    stopDesktopWatch();
    update({ supported: false });
  };
}
export function dismissDesktopCall(snooze = false) {
  closeAlert?.();
  closeAlert = undefined;
  update({ dismissed: true });
  if (snooze) {
    update({ snoozed: true });
    clearTimeout(snoozeTimer);
    snoozeTimer = setTimeout(() => update({ snoozed: false }), 30 * 60_000);
  }
}
export function setRecording(value: boolean) {
  recording = value;
  if (value && state.call) dismissDesktopCall();
}
export async function changeDesktopAlerts(enabled: boolean) {
  const request = ++alertRequest;
  const current = session;
  if (!current || !enabled) {
    update({ system: false, error: undefined });
    return;
  }
  const allowed = await host?.deviceNotifications
    ?.requestPermission()
    .catch(() => false);
  if (current.signal.aborted || request !== alertRequest) return;
  update({
    system: !!allowed,
    error: allowed
      ? undefined
      : 'Allow notifications for Station in your device settings. In-app reminders still work.',
  });
}

export async function startDesktopWatch(
  toast: ReturnType<typeof useToast>,
  open: () => void,
) {
  const activity = host?.audioActivity;
  if (!activity || session) return;
  const current = new AbortController();
  session = current;
  update({ status: 'starting', error: undefined });
  let seen: number | undefined;
  let quietSince: number | undefined;
  function receive(sample: Activity) {
    if (current.signal.aborted) return;
    if (state.status !== 'watching') update({ status: 'watching' });
    const now = Date.now();
    if (!sample.browser && !sample.communication) {
      seen = undefined;
      if (!state.call) return;
      quietSince ??= now;
      if (now - quietSince >= 60_000) {
        closeAlert?.();
        closeAlert = undefined;
        update({ call: undefined, quiet: false, dismissed: false });
      } else if (!state.quiet) update({ quiet: true });
      return;
    }
    quietSince = undefined;
    if (state.quiet) update({ quiet: false });
    if (state.call) return;
    seen ??= now;
    if (now - seen < 2_000) return;
    const call = {
      id: crypto.randomUUID(),
      service: sample.communication ? 'A calling app' : 'A browser',
    };
    const suppressed = recording || !!state.snoozed;
    update({ call, dismissed: suppressed });
    if (suppressed) return;
    const id = toast.showToast({
      message: `${call.service} is using your mic. In a meeting?`,
      duration: 30_000,
      actions: [
        {
          label: 'Open recorder',
          onClick: () => {
            if (state.call === call && !state.dismissed) open();
          },
        },
        {
          label: 'Snooze 30 min',
          onClick: () => {
            if (state.call === call) dismissDesktopCall(true);
          },
        },
      ],
    });
    closeAlert = () => toast.dismissToast(id);
    if (state.system && (document.hidden || !document.hasFocus())) {
      const request = alertRequest;
      void host?.deviceNotifications
        ?.send({
          title: 'In a meeting?',
          body: 'Open Meeting Notes in Station to review recording options.',
        })
        .catch(() => false)
        .then((sent) => {
          if (!sent && !current.signal.aborted && request === alertRequest)
            update({
              system: false,
              error:
                'System alert unavailable. Check notification settings for Station. In-app reminders still work.',
            });
        });
    }
  }
  const result = await activity
    .watch(current.signal, receive)
    .catch(() => 'unavailable');
  if (current.signal.aborted) return;
  stopDesktopWatch(
    result === 'denied'
      ? 'Access declined. Turn on Watch for meetings to try again.'
      : 'Activity monitoring stopped. Turn it on again to reconnect.',
  );
}
