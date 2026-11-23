// Conversation context for the unified assistant.
//
// Every conversation is tagged with the role it was created under and is only
// ever continued by the same owner in the same role. Guests are keyed by a
// hashed session token, signed-in users by their user id. RLS enforces the
// same rule for direct browser access (see the unified_assistant migration);
// this module enforces it for server-side writes, which use the service role.
import type { LlmMessage } from '../_shared/llm.ts';
import type { AssistantRole } from './roles.ts';

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_HISTORY_TURNS = 12;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RichCard = Record<string, unknown> & { type: string };

export type ConversationOwner = {
  role: AssistantRole;
  userId: string | null;
  sessionTokenHash: string | null;
};

export function sanitizeUserMessage(input: unknown, maxLength = MAX_MESSAGE_CHARS): string {
  const text = String(input ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  return text.slice(0, maxLength);
}

export function normalizeConversationHistory(rawHistory: unknown): LlmMessage[] {
  if (!Array.isArray(rawHistory)) return [];
  const normalized: LlmMessage[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = String((item as any).role ?? 'user').toLowerCase();
    const role: LlmMessage['role'] =
      rawRole === 'assistant' || rawRole === 'bot' ? 'assistant' : 'user';
    const content = sanitizeUserMessage((item as any).content ?? '');
    if (!content) continue;
    normalized.push({ role, content });
  }
  return normalized.slice(-MAX_HISTORY_TURNS);
}

/** Returns the id only if the conversation belongs to this owner and role. */
export async function findOwnedConversation(
  db: any,
  conversationId: unknown,
  owner: ConversationOwner
): Promise<string | null> {
  const id = typeof conversationId === 'string' ? conversationId : '';
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await db
    .from('assistant_conversations')
    .select('id, user_id, session_token_hash, assistant_role')
    .eq('id', id)
    .maybeSingle();
  if (error || !data) return null;
  if (data.assistant_role !== owner.role) return null;
  const sameOwner = owner.userId
    ? data.user_id === owner.userId
    : data.user_id === null && !!owner.sessionTokenHash && data.session_token_hash === owner.sessionTokenHash;
  return sameOwner ? String(data.id) : null;
}

export async function persistAssistantTurn({
  db,
  conversationId,
  owner,
  userMessage,
  assistantReply,
  richCards,
}: {
  db: any;
  conversationId: unknown;
  owner: ConversationOwner;
  userMessage: string;
  assistantReply: string;
  richCards: RichCard[];
}): Promise<string | null> {
  if (!db || typeof db.from !== 'function') return null;
  try {
    let convId = await findOwnedConversation(db, conversationId, owner);
    if (!convId) {
      const { data, error } = await db
        .from('assistant_conversations')
        .insert({
          user_id: owner.userId,
          session_token_hash: owner.userId ? null : owner.sessionTokenHash,
          assistant_role: owner.role,
          title: userMessage.slice(0, 80) || 'New conversation',
        })
        .select('id')
        .single();
      if (error || !data?.id) return null;
      convId = String(data.id);
    }

    await db.from('assistant_messages').insert([
      { conversation_id: convId, role: 'user', content: userMessage },
      {
        conversation_id: convId,
        role: 'assistant',
        content: assistantReply,
        rich_cards: richCards.length ? richCards : [],
      },
    ]);
    return convId;
  } catch {
    return null;
  }
}
