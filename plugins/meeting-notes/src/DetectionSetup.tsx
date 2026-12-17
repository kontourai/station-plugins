import { useId, useState } from 'react';
import { version } from '../plugin.json';
import { Icon } from './MeetingVisuals';

const archive = `https://github.com/kontourai/station-plugins/archive/refs/tags/meeting-notes-v${version}.zip`;

export function DetectionSetup() {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<'copied' | 'manual'>();

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(archive);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }

  return (
    <div className="mn-detection">
      <button
        type="button"
        className="button button--secondary"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon name="call" />
        {expanded ? 'Hide setup' : 'Set up call detection'}
      </button>
      <div id={id} hidden={!expanded}>
        <div className="mn-setup mn-detection-guide">
          <strong>Connect a browser tab</strong>
          <p>
            Use desktop Chrome or Edge in the same profile as your call. The
            companion can’t connect to the Station desktop app.
          </p>
          <ol>
            <li>
              <strong>Get the companion</strong>
              <p>
                Paste the link into your browser to download Meeting Notes.
                Unzip it and keep the <b>companion</b> folder in place.
              </p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => void copyAddress()}
              >
                <Icon name={copy === 'copied' ? 'check' : 'download'} /> Copy
                download link
              </button>
              <div role="status">
                {copy === 'copied' &&
                  'Link copied. Paste it into Chrome or Edge.'}
                {copy === 'manual' && (
                  <>
                    Select and copy this address manually:<code>{archive}</code>
                  </>
                )}
              </div>
            </li>
            <li>
              <strong>Load the extension</strong>
              <p>
                Open <code>chrome://extensions</code> or{' '}
                <code>edge://extensions</code>. Turn on <b>Developer mode</b>,
                choose <b>Load unpacked</b> and select the <b>companion</b>{' '}
                folder containing manifest.json.
              </p>
            </li>
            <li>
              <strong>Connect Station</strong>
              <p>
                Open your trusted Station in that browser. In Meeting Notes →
                Capture, turn on <b>Watch for meetings</b>. On that tab, choose{' '}
                <b>Extensions → Station Meeting Notes</b>. Look for the{' '}
                <b>ON</b> badge and keep Capture open.
              </p>
            </li>
          </ol>
          <small>
            Join a call to see a reminder. Recording only starts when you choose
            it.
          </small>
        </div>
      </div>
    </div>
  );
}
