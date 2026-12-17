/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { activate } from '../desktopWatch';
import { MeetingAssistant } from '../MeetingAssistant';

const disposers: Array<() => void> = [];
const navigate = vi.fn();
const showToast = vi.fn();
const dismissToast = vi.fn();
vi.mock('@kontourai/station-sdk', () => ({
  useNavigation: () => ({ navigate, pathname: '/boards/my-notes' }),
  useToast: () => ({ showToast, dismissToast }),
}));

const upload = vi.fn();
vi.mock('@kontourai/station-sdk/client', () => ({
  transcribeAudio: (...args: unknown[]) => upload(...args),
}));

function stream(audio = true) {
  const track = {
    stop: vi.fn(),
    readyState: 'live',
    onended: undefined as undefined | (() => void),
  };
  return {
    track,
    getTracks: () => [track],
    getAudioTracks: () => (audio ? [track] : []),
  };
}
const mic = vi.fn();
const share = vi.fn();
const appended = vi.fn();
function presence(id?: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent('station:meeting', {
        detail: { call: id ? { id, service: 'Zoom' } : null },
      }),
    );
  });
}
const recognized = {
  status: 'transcribed',
  segments: [{ text: 'Test phrase', startMs: 4000 }],
};
function mount() {
  return render(
    <MeetingAssistant apiBase="https://station.example" onAppend={appended} />,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal(
    'MediaRecorder',
    class {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable?: (e: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        Promise.resolve().then(() => {
          this.ondataavailable?.({ data: new Blob(['audio']) });
          this.onstop?.();
        });
      }
    },
  );
  vi.stubGlobal('navigator', {
    mediaDevices: { getDisplayMedia: share, getUserMedia: mic },
  });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:test');
      static revokeObjectURL = vi.fn();
    },
  );
  upload.mockResolvedValue(recognized);
});
afterEach(() => {
  cleanup();
  for (const release of disposers.splice(0)) release();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test('automatic saving never follows a change of destination', async () => {
  const prepare = vi.fn();
  const recorder = (destination: string) => (
    <MeetingAssistant
      apiBase="https://station.example"
      onAppend={appended}
      destination={destination}
      prepareAutomaticSave={prepare}
    />
  );
  const { rerender } = render(recorder('personal'));
  const toggle = screen.getByLabelText(
    'Save and compile automatically',
  ) as HTMLInputElement;
  fireEvent.click(toggle);
  expect(toggle.checked).toBe(true);
  rerender(recorder('project'));
  expect(toggle.checked).toBe(false);
  rerender(recorder('personal'));
  expect(toggle.checked).toBe(false);
  share.mockResolvedValue(stream());
  mic.mockResolvedValue(stream());
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  expect(mic).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
});

test('watch requires opt-in, deduplicates dismissed calls and stops after a sustained departure', async () => {
  const remote = stream();
  const local = stream();
  share.mockResolvedValue(remote);
  mic.mockResolvedValue(local);
  mount();
  presence('a');
  expect(screen.queryByText('Dismiss')).toBeNull();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  presence('a');
  fireEvent.click(screen.getByText('Dismiss'));
  presence('a');
  expect(screen.queryByText('Dismiss')).toBeNull();
  presence('b');
  expect(share).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByText('Record until I leave'));
  });
  presence();
  await act(() => vi.advanceTimersByTimeAsync(11000));
  presence('b');
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(local.track.stop).not.toHaveBeenCalled();
  presence();
  await act(() => vi.advanceTimersByTimeAsync(12000));
  expect(remote.track.stop).toHaveBeenCalledOnce();
  expect(local.track.stop).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledTimes(2);
  expect(appended).not.toHaveBeenCalled();
  const search = screen.getByLabelText('Find in conversation');
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(screen.getByText(/No matching lines/)).toBeTruthy();
  fireEvent.change(search, { target: { value: 'Mic' } });
  expect(screen.getAllByText('Test phrase')).toHaveLength(1);
  expect(screen.getByText('0:04')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Mic label'), {
    target: { value: 'Alex' },
  });
  fireEvent.click(screen.getByText('Append all to transcript'));
  expect(appended).toHaveBeenCalledWith(
    '[0:04] Call: Test phrase\n[0:04] Alex: Test phrase',
  );
});

test('rolling capture transcribes complete files, excludes the pause, and ends when sharing stops', async () => {
  const remote = stream();
  share.mockResolvedValue(remote);
  mic.mockResolvedValue(stream());
  mount();
  fireEvent.click(screen.getByLabelText(/Rolling transcript/));
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  await act(() => vi.advanceTimersByTimeAsync(30100));
  expect(upload).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Mic · Test phrase')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByText('Pause'));
  });
  await act(() => vi.advanceTimersByTimeAsync(60000));
  expect(upload).toHaveBeenCalledTimes(4);
  fireEvent.click(screen.getByText('Resume'));
  await act(async () => {
    remote.track.onended?.();
  });
  expect(upload).toHaveBeenCalledTimes(6);
  expect(screen.getByText('Call sharing ended.')).toBeTruthy();
  fireEvent.click(screen.getByText('Append all to transcript'));
  expect(appended.mock.calls[0][0]).toContain('[0:34] Mic: Test phrase');
});

test('a screen with no shared audio releases video and never starts the mic', async () => {
  const video = stream(false);
  share.mockResolvedValue(video);
  mount();
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  expect(screen.getByRole('alert').textContent).toContain('No Call audio');
  expect(video.track.stop).toHaveBeenCalledOnce();
  expect(mic).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});

test('closing during microphone permission releases shared and late streams, with no upload', async () => {
  const remote = stream();
  const local = stream();
  share.mockResolvedValue(remote);
  let resolve!: (value: typeof local) => void;
  mic.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = mount();
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  view.unmount();
  expect(remote.track.stop).toHaveBeenCalledOnce();
  await act(async () => resolve(local));
  expect(local.track.stop).toHaveBeenCalledOnce();
  expect(upload).not.toHaveBeenCalled();
});

test('failed import remains recoverable, and cancellation discards late recognition', async () => {
  upload.mockResolvedValueOnce({
    status: 'unavailable',
    reason: 'needs-consent',
  });
  mount();
  await act(async () => {
    fireEvent.change(screen.getByLabelText(/Transcribe a recording/), {
      target: { files: [new File(['audio'], 'test.wav')] },
    });
  });
  expect(screen.getByRole('alert').textContent).toContain('Local speech tools');
  let resolve!: (value: typeof recognized) => void;
  upload.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await act(async () => {
    fireEvent.click(screen.getByText('Retry failed audio'));
  });
  fireEvent.click(screen.getByText('Cancel and discard audio'));
  expect(upload.mock.calls[1][2].signal.aborted).toBe(true);
  await act(async () => resolve(recognized));
  expect(screen.queryByText('Append all to transcript')).toBeNull();
  expect(appended).not.toHaveBeenCalled();
});

test('silent and audible tracks are distinguished, then both meters release on pause', async () => {
  const close = vi.fn().mockResolvedValue(undefined);
  let next = 0;
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      close = close;
      resume = async () => {};
      createMediaStreamSource = () => ({ connect: vi.fn() });
      createAnalyser() {
        const level = next++ === 0 ? 0 : 0.5;
        return {
          fftSize: 16,
          getFloatTimeDomainData: (data: Float32Array) => data.fill(level),
        };
      }
    },
  );
  share.mockResolvedValue(stream());
  mic.mockResolvedValue(stream());
  mount();
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  await act(() => vi.advanceTimersByTimeAsync(5100));
  expect(
    screen.getByText('Audio detected').parentElement?.textContent,
  ).toContain('Mic');
  expect(
    screen.getByText('No sound detected').parentElement?.textContent,
  ).toContain('Call');
  await act(async () => {
    fireEvent.click(screen.getByText('Pause'));
  });
  expect(close).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Audio detected')).toBeNull();
});

function alerts(permission: NotificationPermission) {
  const created = vi.fn();
  const request = vi.fn().mockResolvedValue('denied');
  const close = vi.fn();
  vi.stubGlobal(
    'Notification',
    class {
      static permission = permission;
      static requestPermission = request;
      close = close;
      constructor(title: string, options: NotificationOptions) {
        created(title, options, this);
      }
    },
  );
  const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  showToast.mockReturnValue('local-toast');
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  return { created, request, close, focus };
}

test('background prompts open the recorder without capturing, and expire with the call', () => {
  const { created, close, focus } = alerts('granted');
  presence('station-only');
  expect(created).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledOnce();
  presence();
  fireEvent.click(screen.getByLabelText('System notifications'));
  presence('private-call');
  presence('private-call');
  expect(created).toHaveBeenCalledOnce();
  const [title, options, alert] = created.mock.calls[0];
  expect(title).toBe('Record this meeting?');
  expect(JSON.stringify(options)).not.toMatch(/Zoom|private-call/);
  alert.onclick();
  expect(focus).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(screen.getByText('Zoom call detected'));
  expect(close).toHaveBeenCalledOnce();
  expect(share).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
  presence();
  expect(dismissToast).toHaveBeenCalledWith('local-toast');
  alert.onclick();
  expect(focus).toHaveBeenCalledOnce();
  presence('private-call');
  expect(created).toHaveBeenCalledOnce();
  expect(showToast).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Dismiss'));
  presence('private-call');
  expect(screen.queryByText('Dismiss')).toBeNull();
  presence('next');
  expect(created).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(45000));
  expect(screen.queryByText('Dismiss')).toBeNull();
  expect(close).toHaveBeenCalledTimes(3);
});

test('denying system notifications keeps the actionable Station prompt and skips media permissions', async () => {
  const { created, request } = alerts('default');
  expect(request).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByLabelText('System notifications'));
  });
  expect(request).toHaveBeenCalledOnce();
  expect(screen.getByText(/Allow notifications in site settings/)).toBeTruthy();
  presence('one');
  const { action } = showToast.mock.calls[0][0];
  expect(action.label).toBe('Open recorder');
  action.onClick();
  expect(document.activeElement).toBe(screen.getByText('Zoom call detected'));
  expect(created).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
});

test('foreground calls use only Station and a manual recording suppresses new alerts', async () => {
  const { created } = alerts('granted');
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  fireEvent.click(screen.getByLabelText('System notifications'));
  presence('one');
  expect(created).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Dismiss'));
  expect(dismissToast).toHaveBeenCalledWith('local-toast');
  share.mockResolvedValue(stream());
  mic.mockResolvedValue(stream());
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  presence('two');
  expect(created).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledOnce();
});

test('setup opens inline, copies the companion link and closes on connection without capturing', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  const setup = screen.getByRole('button', { name: 'Set up call detection' });
  expect(setup.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(setup);
  expect(setup.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Load unpacked')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Copy download link' }));
  });
  expect(writeText).toHaveBeenCalledWith(
    expect.stringMatching(
      /^https:\/\/github.com\/kontourai\/station-plugins\/archive\/refs\/tags\/meeting-notes-v\d+\.\d+\.\d+\.zip$/,
    ),
  );
  expect(screen.getByText(/Link copied/)).toBeTruthy();
  presence();
  expect(screen.queryByText('Load unpacked')).toBeNull();
  expect(screen.getByText(/Watching browser calls/)).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(46000));
  expect(
    screen
      .getByRole('button', { name: 'Set up call detection' })
      .getAttribute('aria-expanded'),
  ).toBe('false');
  expect(mic).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
});

test('a blocked clipboard leaves a selectable address and watch off clears setup', async () => {
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  fireEvent.click(screen.getByText('Set up call detection'));
  await act(async () => {
    fireEvent.click(screen.getByText('Copy download link'));
  });
  expect(screen.getByText(/Select and copy/)).toBeTruthy();
  expect(
    screen.getByText(/^https:\/\/github.com\/kontourai.*\.zip$/),
  ).toBeTruthy();
  fireEvent.click(screen.getByText('Hide setup'));
  expect(
    screen.queryByRole('button', { name: 'Copy download link' }),
  ).toBeNull();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  expect(screen.queryByText('Set up call detection')).toBeNull();
});

function desktopHost() {
  let sample!: (value: { browser: boolean; communication: boolean }) => void;
  let end!: (value: 'denied' | 'stopped' | 'unavailable') => void;
  const watch = vi.fn((signal: AbortSignal, receive: typeof sample) => {
    sample = receive;
    return new Promise<'denied' | 'stopped' | 'unavailable'>((resolve) => {
      end = resolve;
      signal.addEventListener('abort', () => resolve('stopped'));
    });
  });
  const send = vi.fn().mockResolvedValue(true);
  const requestPermission = vi.fn().mockResolvedValue(true);
  const dispose = activate({
    audioActivity: { watch },
    deviceNotifications: { send, requestPermission },
  });
  disposers.push(dispose);
  return {
    watch,
    send,
    requestPermission,
    dispose,
    finish: async (value: 'denied' | 'unavailable') =>
      act(async () => end(value)),
    tick: async (browser: boolean, ms = 2000, communication = false) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
        sample({ browser, communication });
      });
    },
  };
}

test('a desktop prompt survives leaving Capture, returns through navigation and never opens media', async () => {
  const host = desktopHost();
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  const view = mount();
  expect(host.watch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  expect(screen.queryByText('Set up call detection')).toBeNull();
  expect(screen.getByText(/Allow activity access/)).toBeTruthy();
  await host.tick(false);
  expect(host.requestPermission).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByLabelText('System notifications'));
  });
  view.unmount();
  await host.tick(true);
  expect(showToast).not.toHaveBeenCalled();
  await host.tick(true);
  expect(showToast).toHaveBeenCalledOnce();
  expect(host.send).toHaveBeenCalledOnce();
  const actions = showToast.mock.calls[0][0].actions;
  actions[0].onClick();
  expect(navigate).toHaveBeenCalledWith('/boards/my-notes', { tab: 'capture' });
  mount();
  expect(screen.getByText('In a meeting?')).toBeTruthy();
  await host.tick(false);
  await host.tick(true, 16000);
  expect(showToast).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Dismiss'));
  expect(screen.queryByText('In a meeting?')).toBeNull();
  expect(mic).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  expect(host.watch.mock.calls[0][0].aborted).toBe(true);
  await host.tick(true);
  expect(showToast).toHaveBeenCalledOnce();
});

test('desktop prompts respect snooze and ignore samples from a disposed plugin', async () => {
  const host = desktopHost();
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  await host.tick(false, 2000, true);
  await host.tick(false, 2000, true);
  expect(showToast.mock.calls[0][0].message).toContain('calling app');
  act(() => showToast.mock.calls[0][0].actions[1].onClick());
  await host.tick(false);
  await host.tick(false, 60000);
  await host.tick(true);
  await host.tick(true);
  expect(showToast).toHaveBeenCalledOnce();
  await host.tick(false);
  await host.tick(false, 1800000);
  await host.tick(true);
  await host.tick(true);
  expect(showToast).toHaveBeenCalledTimes(2);
  act(() => host.dispose());
  expect(host.watch.mock.calls[0][0].aborted).toBe(true);
  await host.tick(true);
  expect(showToast).toHaveBeenCalledTimes(2);
  expect(host.send).not.toHaveBeenCalled();
});

test('denial is actionable, and losing detection never silently ends a recording', async () => {
  const host = desktopHost();
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  await host.finish('denied');
  expect(screen.getByText(/Access declined/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  await host.tick(true);
  await host.tick(true);
  mic.mockResolvedValue(stream());
  share.mockResolvedValue(stream());
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  await host.finish('unavailable');
  await act(() => vi.advanceTimersByTimeAsync(80000));
  expect(screen.getByText(/Stop recording manually/)).toBeTruthy();
  expect(screen.getByText('Stop recording')).toBeTruthy();
});

test('real recorder flow waits through a short mute, then stops after sustained inactivity', async () => {
  const host = desktopHost();
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  await host.tick(true);
  await host.tick(true);
  const local = stream();
  mic.mockResolvedValue(local);
  share.mockResolvedValue(stream());
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  expect(mic).toHaveBeenCalledOnce();
  await host.tick(false);
  await host.tick(true, 40000);
  expect(local.track.stop).not.toHaveBeenCalled();
  await host.tick(false);
  await host.tick(false, 60000);
  await act(() => vi.advanceTimersByTimeAsync(12000));
  expect(local.track.stop).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Append all to transcript')).toBeTruthy();
});

test('desktop activity returning during the stop countdown cancels it, and a user can turn off the watch mid-recording', async () => {
  const host = desktopHost();
  mount();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  await host.tick(true);
  await host.tick(true);
  const local = stream();
  mic.mockResolvedValue(local);
  share.mockResolvedValue(stream());
  await act(async () => {
    fireEvent.click(screen.getByText('Record meeting'));
  });
  await host.tick(false);
  await host.tick(false, 60000);
  expect(screen.getByText(/Stopping shortly/)).toBeTruthy();
  await host.tick(true);
  await host.tick(true);
  await host.tick(true, 13000);
  expect(screen.queryByText(/Stopping shortly/)).toBeNull();
  expect(local.track.stop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Watch for meetings'));
  expect(host.watch.mock.calls[0][0].aborted).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(80000));
  expect(local.track.stop).not.toHaveBeenCalled();
  expect(screen.getByText(/Stop recording manually/)).toBeTruthy();
});
