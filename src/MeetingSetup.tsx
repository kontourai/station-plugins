import {
  useNavigation,
  usePluginSettingsMutation,
} from '@kontourai/station-sdk';
import * as client from '@kontourai/station-sdk/client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { name } from '../plugin.json';
import { Icon, Soundmark } from './MeetingVisuals';

export function AssistantSetup() {
  const enable = usePluginSettingsMutation();
  return (
    <section className="mn-hero" aria-label="Recording setup">
      <div>
        <h3>Record and transcribe meetings</h3>
        <p>
          Turn on Meeting assistant for this plugin. Recording and call
          detection stay off until you start them.
        </p>
        <div className="mn-actions">
          <button
            type="button"
            className="button button--primary"
            disabled={enable.isPending}
            onClick={() =>
              enable.mutate({ name, settings: { meetingAssistant: true } })
            }
          >
            <Icon name="mic" />
            {enable.isPending ? 'Turning on…' : 'Enable Meeting assistant'}
          </button>
        </div>
        {enable.isError && <p role="alert">{enable.error.message}</p>}
        <small>
          Feature preview · Audio requires Local speech. You can always paste or
          upload text below.
        </small>
      </div>
      <Soundmark detected={false} />
    </section>
  );
}

export function SpeechPreviewSetup({ hasDraft }: { hasDraft: boolean }) {
  const { navigate } = useNavigation();
  return (
    <div className="mn-heading mn-live-capture">
      <p>Turn on Local speech in Feature previews to record or import audio.</p>
      {hasDraft && (
        <small>Save or copy your draft before leaving Capture.</small>
      )}
      {navigate && (
        <button
          className="button button--secondary"
          type="button"
          onClick={() =>
            navigate(
              '/settings?view=feature-previews&highlight=feature-previews',
            )
          }
        >
          Open Feature previews
        </button>
      )}
    </div>
  );
}

// Older SDKs lack media tool discovery. Only operators can inspect or install
// tools. Other users can still use a configured transcription service.
const readTools =
  'getMediaToolsStatus' in client &&
  typeof client.getMediaToolsStatus === 'function'
    ? client.getMediaToolsStatus
    : undefined;
const download =
  'downloadMediaTools' in client &&
  typeof client.downloadMediaTools === 'function'
    ? client.downloadMediaTools
    : undefined;
type Tool = {
  component: string;
  bytes: number;
  resolution: { status: string };
  progress?: { receivedBytes: number };
  failure?: string;
};

export function SpeechTools({ apiBase }: { apiBase: string }) {
  const status = useQuery({
    queryKey: [name, 'speech-tools', apiBase],
    enabled: !!readTools,
    queryFn: async ({ signal }): Promise<Tool[]> => {
      if (!readTools) throw new Error('Speech setup is unavailable.');
      return (await readTools(apiBase, { signal })).components;
    },
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.some((t) => t.progress) ? 1500 : false,
  });
  const install = useMutation({
    retry: false,
    mutationFn: async (components: string[]) => {
      if (!download) throw new Error('Speech downloads are unavailable.');
      return download(apiBase, { consent: true, components });
    },
    onSettled: () => status.refetch(),
  });
  if (!readTools || status.isLoading) return null;
  const missing =
    status.data?.filter((t) => t.resolution.status !== 'ready') ?? [];
  if (!missing.length && !status.isError) return null;
  const busy = install.isPending || missing.some((t) => t.progress);
  const canInstall =
    download &&
    !status.isError &&
    missing.every((t) => t.resolution.status === 'needs-consent');
  const mb = Math.ceil(missing.reduce((n, t) => n + t.bytes, 0) / 1e6);
  return (
    <div className="mn-heading mn-setup" role="status">
      <div>
        <strong>
          {busy
            ? 'Installing local speech tools…'
            : canInstall
              ? 'Transcription needs speech tools'
              : 'Could not confirm speech tools'}
        </strong>
        <p>
          {canInstall
            ? 'Install on this Station before recording. Text notes work without the download.'
            : 'Ask your Station operator to check Local speech before recording.'}
        </p>
        {(install.isError || missing.some((t) => t.failure)) && (
          <p>Download failed. Check the connection and try again.</p>
        )}
      </div>
      {!busy && (
        <button
          type="button"
          className="button button--secondary"
          disabled={status.isFetching}
          onClick={() =>
            canInstall
              ? install.mutate(missing.map((t) => t.component))
              : void status.refetch()
          }
        >
          {canInstall ? `Download ${mb} MB` : 'Check again'}
        </button>
      )}
    </div>
  );
}
