// The in-app chat: calls Claude straight from the browser with the rider's own Anthropic API key.
// The key stays in this browser's storage (never in the synced settings) and is only sent to Anthropic.
import type Anthropic from '@anthropic-ai/sdk';
import { load, remove, save } from './storage';
import { CHAT_INSTRUCTIONS } from './chatContext';

export const CHAT_MODEL = 'claude-sonnet-5-5';
const K_KEY = 'ta.anthropicKey';

export type ChatParam = Anthropic.Beta.Messages.BetaMessageParam;
export interface ChatTurn {
  role: 'user' | 'assistant';
  /** what's shown */
  text: string;
  /** exactly what goes back to the API (assistant turns keep their thinking blocks unchanged) */
  content: Anthropic.Beta.Messages.BetaMessageContentParam;
}
export interface ChatState {
  /** the training snapshot this conversation uses: fixed for the whole conversation so the prompt cache holds */
  context: string | null;
  contextAt: number | null;
  turns: ChatTurn[];
}
export const EMPTY_CHAT: ChatState = { context: null, contextAt: null, turns: [] };

export const getChatKey = (): string => load<string>(K_KEY, '') || '';
export const setChatKey = (k: string) => (k.trim() ? save(K_KEY, k.trim()) : remove(K_KEY));
export const chatStoreKey = (who: string | null) => `ta.chat.${who ?? 'me'}`;

export class ChatError extends Error {
  constructor(
    message: string,
    public kind: 'key' | 'limit' | 'network' | 'refusal' | 'other' | 'aborted',
  ) {
    super(message);
  }
}

/** Send the conversation and stream the reply. Returns the turn to store. */
export async function sendChat(opts: {
  apiKey: string;
  context: string;
  history: ChatTurn[];
  onText: (soFar: string) => void;
  signal?: AbortSignal;
}): Promise<ChatTurn> {
  const { default: AnthropicSdk } = await import('@anthropic-ai/sdk');
  const client = new AnthropicSdk({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true });
  let text = '';
  try {
    const stream = client.beta.messages.stream(
      {
        model: CHAT_MODEL,
        max_tokens: 64000,
        // If a safety check declines, the API retries on a fallback model in the same call
        betas: ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
        output_config: { effort: 'medium' },
        // Instructions and this conversation's training snapshot never change mid-conversation, so they're cached
        cache_control: { type: 'ephemeral' },
        system: [
          { type: 'text', text: CHAT_INSTRUCTIONS },
          { type: 'text', text: `The rider's training data, from the app:\n\n${opts.context}` },
        ],
        messages: opts.history.map((t): ChatParam => ({ role: t.role, content: t.content }) as ChatParam),
      },
      { signal: opts.signal },
    );
    stream.on('text', (delta) => {
      text += delta;
      opts.onText(text);
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new ChatError("Claude couldn't answer that one. Try asking it a different way.", 'refusal');
    const shown = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n').trim() || text;
    return { role: 'assistant', text: shown, content: msg.content as Anthropic.Beta.Messages.BetaMessageContentParam };
  } catch (e) {
    if (e instanceof ChatError) throw e;
    if (e instanceof AnthropicSdk.APIUserAbortError || opts.signal?.aborted) throw new ChatError('Stopped.', 'aborted');
    if (e instanceof AnthropicSdk.AuthenticationError) throw new ChatError('That Anthropic API key was rejected. Check it in the key settings below.', 'key');
    if (e instanceof AnthropicSdk.PermissionDeniedError) throw new ChatError("Your Anthropic key doesn't have access to this model. Check your Anthropic Console account.", 'key');
    if (e instanceof AnthropicSdk.RateLimitError) throw new ChatError('Too many requests on your Anthropic account right now (or no credit left). Wait a minute, or check billing in the Anthropic Console.', 'limit');
    if (e instanceof AnthropicSdk.APIConnectionError) throw new ChatError("Couldn't reach Anthropic. Check your connection and try again.", 'network');
    // e.g. no credit left on the account: Anthropic's message says what to fix
    if (e instanceof AnthropicSdk.BadRequestError) throw new ChatError(`Anthropic couldn't take this request: ${e.message}`, 'other');
    if (e instanceof AnthropicSdk.APIError) throw new ChatError(`Anthropic returned an error${e.status ? ` (${e.status})` : ''}. Try again in a moment.`, 'other');
    throw new ChatError((e as Error).message || 'Something went wrong.', 'other');
  }
}
