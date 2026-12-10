import { aiChoiceSchema, AUTO_AI, type AiChoice } from '@worklyn/shared';

const KEY = 'worklyn:chat-ai';

/** The AI you last picked for a chat (D96): new chats start with it. */
export function readLastChatAi(): AiChoice {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (aiChoiceSchema.safeParse(JSON.parse(raw)).data ?? AUTO_AI) : AUTO_AI;
  } catch {
    return AUTO_AI;
  }
}

export function writeLastChatAi(choice: AiChoice) {
  try {
    localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    /* private mode or full: not remembered */
  }
}
