import { useEffect, useRef, useState } from 'react';
import { buildChatContext } from '../lib/chatContext';
import { ChatError, EMPTY_CHAT, chatStoreKey, getChatKey, sendChat, setChatKey, type ChatState, type ChatTurn } from '../lib/chat';
import { load, save } from '../lib/storage';
import { useApp } from '../lib/store';

const SUGGESTIONS = [
  'Why is my workout today planned the way it is?',
  'Am I recovered enough for a hard session today?',
  'How is my fitness tracking toward my goal race?',
  'What should I eat and drink for my next long ride?',
];

const timeOf = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function KeySetup({ onSaved, hasKey }: { onSaved: () => void; hasKey: boolean }) {
  const [k, setK] = useState('');
  return (
    <div className="stack">
      {!hasKey && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            The chat connects to <b>your own Anthropic account</b> and uses the API credits on it, so each question is billed to you by Anthropic, usually 1–3 cents. If you already have an Anthropic (Claude Console) account with credits, you only need to make a key from it.
          </p>
          <p className="tiny muted" style={{ margin: 0 }}>
            A Claude.ai Pro or Max subscription can't be used: Anthropic bills API use (which this chat is) separately from claude.ai plans, even on the same email.
          </p>
        </>
      )}
      <ol className="tiny muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
        <li>
          Go to <a href="https://console.anthropic.com" target="_blank" rel="noreferrer">console.anthropic.com</a> and sign in with your existing Anthropic account (or create one).
        </li>
        <li>
          Get your API key: in the Console go to <b>Settings → API keys</b> (or open <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console.anthropic.com/settings/keys</a>), tap <b>Create key</b>, name it something like "Training app" and copy it. It starts with sk-ant- and is only shown once, so paste it straight in.
        </li>
        <li>Paste it below and tap Save key. It's saved only in this browser, isn't synced to your other devices, and is only ever sent to Anthropic. Do this once on each device you use.</li>
      </ol>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input className="input" type="password" autoComplete="off" style={{ flex: '1 1 220px' }} placeholder="sk-ant-…" value={k} onChange={(e) => setK(e.target.value)} />
        <button
          className="btn primary"
          disabled={!k.trim()}
          onClick={() => {
            setChatKey(k);
            setK('');
            onSaved();
          }}
        >
          Save key
        </button>
        {hasKey && (
          <button
            className="btn ghost"
            onClick={() => {
              setChatKey('');
              onSaved();
            }}
          >
            Remove key
          </button>
        )}
      </div>
    </div>
  );
}

/** Light formatting for replies: paragraphs, "-" lists and **bold**. */
function Reply({ text }: { text: string }) {
  const bold = (s: string, k: number) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <b key={`${k}-${i}`}>{p.slice(2, -2)}</b> : p));
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        if (lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l)))
          return (
            <ul key={i} className="chat-list">
              {lines.map((l, j) => (
                <li key={j}>{bold(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''), j)}</li>
              ))}
            </ul>
          );
        return (
          <p key={i} style={{ whiteSpace: 'pre-wrap' }}>
            {bold(b, i)}
          </p>
        );
      })}
    </>
  );
}

export function ChatPage() {
  const app = useApp();
  const who = app.account?.id ?? app.profile?.id ?? null;
  const store = chatStoreKey(who);
  const [key, setKey] = useState(getChatKey);
  const [chat, setChat] = useState<ChatState>(() => load<ChatState>(store, EMPTY_CHAT));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setChat(load<ChatState>(store, EMPTY_CHAT));
  }, [store]);
  useEffect(() => {
    save(store, chat);
  }, [store, chat]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [chat.turns.length, partial]);

  const snapshot = () =>
    buildChatContext({
      asOf: app.asOf,
      name: app.account?.name ?? app.profile?.name ?? null,
      coach: app.account?.role === 'coach',
      goal: app.settings.goal,
      profile: app.profile,
      ftp: app.ftp,
      readiness: app.readiness,
      status: app.status,
      plan: app.plan,
      nextPlan: app.nextPlan,
      activities: app.data.activities,
      events: app.events,
      performance: app.performance,
      power: app.power,
      lastRest: app.lastRest,
    });

  const send = async (q: string) => {
    const question = q.trim();
    if (!question || busy || !key) return;
    setError(null);
    // The data snapshot is taken at the first question and kept for the whole conversation
    const context = chat.context ?? snapshot();
    const contextAt = chat.contextAt ?? Date.now();
    const userTurn: ChatTurn = { role: 'user', text: question, content: question };
    const history = [...chat.turns, userTurn];
    setChat({ context, contextAt, turns: history });
    setInput('');
    setBusy(true);
    setPartial('');
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const reply = await sendChat({ apiKey: key, context, history, onText: setPartial, signal: ctl.signal });
      setChat({ context, contextAt, turns: [...history, reply] });
      setShowKey(false);
    } catch (e) {
      const err = e as ChatError;
      // Take the question back out so the conversation stays valid, and put it back in the box
      setChat({ context: chat.context ? context : null, contextAt: chat.context ? contextAt : null, turns: chat.turns });
      setInput(question);
      if (err.kind !== 'aborted') setError(err.message);
      if (err.kind === 'key') setShowKey(true);
    } finally {
      setBusy(false);
      setPartial('');
      abort.current = null;
    }
  };

  const newChat = () => {
    abort.current?.abort();
    setChat(EMPTY_CHAT);
    setError(null);
  };

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <h1>Chat</h1>
        <div className="row" style={{ gap: 6 }}>
          {chat.turns.length > 0 && (
            <button className="btn sm" onClick={newChat} disabled={busy}>
              New chat
            </button>
          )}
          {key && (
            <button className="btn sm ghost" onClick={() => setShowKey((x) => !x)}>
              API key
            </button>
          )}
        </div>
      </div>

      {(!key || showKey) && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-head">
            <b>{key ? 'Your Anthropic API key' : 'Set up the chat'}</b>
          </div>
          <KeySetup
            hasKey={!!key}
            onSaved={() => {
              setKey(getChatKey());
              setShowKey(false);
              setError(null);
            }}
          />
        </div>
      )}

      {key && (
        <div className="chat">
          {chat.turns.length === 0 && !busy && (
            <div className="card stack">
              <p className="muted" style={{ margin: 0 }}>
                Ask about your plan, recovery or training. Claude sees your plan for this week and next, your readiness, HRV and sleep, fitness and form, power and the last 3 weeks of rides.
              </p>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="chip-btn" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat.turns.map((t, i) => (
            <div key={i} className={`chat-msg ${t.role}`}>
              {t.role === 'assistant' ? <Reply text={t.text} /> : <p style={{ whiteSpace: 'pre-wrap' }}>{t.text}</p>}
            </div>
          ))}
          {busy && <div className="chat-msg assistant">{partial ? <Reply text={partial} /> : <p className="muted">Thinking…</p>}</div>}
          {error && <div className="chat-error tiny">{error}</div>}
          <div ref={endRef} />
          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <textarea
              className="input"
              rows={2}
              placeholder="Ask about your training…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            {busy ? (
              <button type="button" className="btn" onClick={() => abort.current?.abort()}>
                Stop
              </button>
            ) : (
              <button type="submit" className="btn primary" disabled={!input.trim()}>
                Send
              </button>
            )}
          </form>
          {chat.contextAt && (
            <div className="tiny muted">
              This chat uses your data from {timeOf(chat.contextAt)}. Start a new chat to use your latest data. Answers can be wrong, so check anything important.
            </div>
          )}
        </div>
      )}
    </>
  );
}
