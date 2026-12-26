import {
  useActiveChatState,
  useAgents,
  useAuth,
  useLaunchChat,
  useNavigation,
  useOpenConversation,
  useSDK,
  useSendMessage,
  useToast,
} from '@kontourai/station-sdk';
import { useEffect, useRef, useState } from 'react';
import { AGENT } from './api.js';
import type { EpisodeStatusView } from './types.js';

interface Link {
  session: string;
  conversation?: string;
}

function read(key: string): Link | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      typeof saved?.session === 'string' &&
      saved.session &&
      (saved.conversation === undefined ||
        typeof saved.conversation === 'string')
    )
      return saved;
  } catch {
    /* Tab storage may be disabled. */
  }
}

export function useGuardianSession(episode: EpisodeStatusView | null) {
  const { apiBase } = useSDK();
  const { user } = useAuth();
  const agent = useAgents().find(
    (row) => `${row.plugin}:${row.slug}` === AGENT,
  );
  const launch = useLaunchChat();
  const send = useSendMessage();
  const reopen = useOpenConversation();
  const navigation = useNavigation();
  const { showToast } = useToast();
  const key = JSON.stringify([
    'ci-guardian',
    apiBase,
    user?.alias,
    episode?.repository,
    episode?.episodeKey,
  ]);
  const [links, setLinks] = useState<Record<string, Link>>({});
  const link = links[key] ?? read(key);
  const chat = useActiveChatState(link?.session ?? '');
  const live =
    !!agent &&
    !!chat &&
    chat.agentSlug === agent.slug &&
    (!link?.conversation || link.conversation === chat.conversationId);
  const [pending, setPending] = useState(false);
  const locked = useRef(false);

  function remember(value: Link) {
    setLinks((prev) => ({ ...prev, [key]: value }));
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Keep in memory. */
    }
  }

  useEffect(() => {
    if (live && link && !link.conversation && chat.conversationId) {
      remember({ session: link.session, conversation: chat.conversationId });
    }
  }, [key, live, link?.session, link?.conversation, chat?.conversationId]);

  async function open(prompt?: string) {
    if (!episode) return;
    if (!prompt && live && link) {
      navigation.setActiveChat(link.session);
      navigation.setDockState(true);
      return;
    }
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    try {
      if (!agent) throw new Error('The CI Guardian agent is unavailable.');
      if (prompt) {
        // Capture the returned tab before dispatch, even for a long-running turn.
        const session = await launch(agent.slug, agent.name);
        if (!session) throw new Error('Guardian could not start a session.');
        remember({ session });
        await send(session, agent.slug, undefined, prompt);
        return;
      }
      if (!link || chat)
        throw new Error('This Guardian session is unavailable.');
      const session =
        link.conversation &&
        (await reopen(link.conversation, agent.slug, agent.name));
      if (!session)
        throw new Error('Could not reopen the linked Guardian conversation.');
      remember({ ...link, session });
      navigation.setActiveChat(session);
      navigation.setDockState(true);
    } catch (error) {
      showToast({ type: 'error', message: (error as Error).message });
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return {
    linked: !!agent && (live || (!chat && !!link?.conversation)),
    open,
    pending,
    canJump: live || !pending,
  };
}
