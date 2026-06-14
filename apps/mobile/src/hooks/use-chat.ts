import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Mobile in-session chat control data layer (feature 006, US1–US7). Mirrors
 * apps/web's use-chat. Every call goes through the generated `@repo/api-client`
 * only (Article XIX); chat history + chat-control server state lives in TanStack
 * Query. The control plane is authoritative for who may announce / DM / pin /
 * delete; these hooks render the typed state and post the authorized writes (the
 * client never authorizes). The session socket (`use-session-socket`)
 * invalidates the history query on each committed delta — the socket is a hint,
 * REST is the reconciliation. A 403 (`ANNOUNCE_NOT_PERMITTED` /
 * `PRIVATE_NOT_PERMITTED` / `DELETE_NOT_PERMITTED`) surfaces as a typed envelope
 * the caller branches on by `code`.
 */

export type ChatMessageDto = components['schemas']['ChatMessageDto'];
export type ChatHistoryDto = components['schemas']['ChatHistoryDto'];
export type ChatPolicyDto = components['schemas']['ChatPolicyDto'];
export type ChatStaffConfigDto = components['schemas']['ChatStaffConfigDto'];
export type ChatScope = ChatMessageDto['scope'];
export type ChatAnnounceMode = ChatPolicyDto['announceMode'];

const CHAT_KEY = 'session-chat';
const CHAT_STAFF_KEY = 'session-chat-staff';

/** The authoritative chat history for the room (scoped to the caller's visibility). */
export function useChatHistory(
  sessionToken: string | null,
  meetingId: string | null,
  options: { pollMs?: number; enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    meetingId !== null;
  return useQuery({
    queryKey: [CHAT_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<ChatHistoryDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/chat', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

/** The vertical-aware canned messages + compliance prompts (staff tokens only). */
export function useChatStaffConfig(
  sessionToken: string | null,
  meetingId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    meetingId !== null;
  return useQuery({
    queryKey: [CHAT_STAFF_KEY, meetingId, sessionToken],
    enabled,
    queryFn: async (): Promise<ChatStaffConfigDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/chat/staff', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useChatInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [CHAT_KEY] });
  };
}

/** Post a room message (POST /chat/messages). (US1) */
export function usePostRoomMessage(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      body?: string;
      fileRef?: string;
    }): Promise<ChatMessageDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/chat/messages', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Post an announcement — default-deny on who may announce (POST /chat/announcements). (US2) */
export function usePostAnnouncement(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      body: string;
    }): Promise<ChatMessageDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/chat/announcements', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Send a private message — default-deny role-pair matrix (POST /chat/private). (US3) */
export function usePostPrivateMessage(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      recipientParticipantIds: string[];
      body?: string;
      fileRef?: string;
    }): Promise<ChatMessageDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/chat/private', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Set the announce/private policy — host only (PUT /chat/policy). (US2) */
export function useSetChatPolicy(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      announceMode?: ChatAnnounceMode;
      allowHostParticipantPrivate?: boolean;
      allowAssistantParticipantPrivate?: boolean;
    }): Promise<ChatPolicyDto> =>
      unwrap(
        await apiClient.PUT('/session/{meetingId}/chat/policy', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Pin a message — host only (POST /chat/pin). (US4) */
export function usePinMessage(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      messageId: string;
    }): Promise<ChatPolicyDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/chat/pin', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Unpin — host only (DELETE /chat/pin). (US4) */
export function useUnpinMessage(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
    }): Promise<ChatPolicyDto> =>
      unwrap(
        await apiClient.DELETE('/session/{meetingId}/chat/pin', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Moderation delete — default-deny; tombstones (POST /chat/messages/:id/delete). (US7) */
export function useDeleteMessage(meetingId: string) {
  const invalidate = useChatInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      messageId: string;
      reason?: string;
      hard?: boolean;
    }): Promise<ChatMessageDto> =>
      unwrap(
        await apiClient.POST(
          '/session/{meetingId}/chat/messages/{messageId}/delete',
          {
            params: { path: { meetingId, messageId: input.messageId } },
            body: {
              sessionToken: input.sessionToken,
              ...(input.reason !== undefined ? { reason: input.reason } : {}),
              ...(input.hard !== undefined ? { hard: input.hard } : {}),
            },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

export const chatQueryKeys = { chat: CHAT_KEY, staff: CHAT_STAFF_KEY } as const;
