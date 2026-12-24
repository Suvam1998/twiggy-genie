'use client';
import { useEffect, useRef, useState } from 'react';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];
const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'];

type Item =
  | { kind: 'user' | 'bot' | 'error'; text: string }
  | { kind: 'tool'; id: string; name: string; args: unknown; ok?: boolean; result?: unknown }
  | { kind: 'preview'; preview: any };

async function api(path: string, token: string, method = 'GET', body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error?.message ?? 'Request failed'), { status: res.status });
  return json;
}

async function readEvents(res: Response, onEvent: (e: any) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop()!;
    for (const p of parts) if (p.startsWith('data: ')) onEvent(JSON.parse(p.slice(6)));
  }
}

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    try { setToken(localStorage.getItem('twiggy_token') ?? ''); } catch { setToken(''); }
  }, []);
  const save = (t: string) => {
    try { localStorage.setItem('twiggy_token', t); } catch { /* private mode */ }
    setToken(t);
  };
  if (token === null) return null;
  return token ? <Genie token={token} logout={() => save('')} /> : <Auth onToken={save} />;
}

const CRAVINGS = [
  ['🍛', 'Biryani', 'Show me a good biryani'],
  ['🌶️', 'Spicy', 'Something spicy under 300'],
  ['🥗', 'Light', 'A light, healthy meal'],
  ['🍨', 'Dessert', 'A dessert under 150'],
  ['⚡', 'Quick', 'Something that arrives in 30 minutes'],
];
const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

function ProfileFields({ initial }: { initial?: any }) {
  return (
    <>
      <label>City<select name="city" defaultValue={initial?.city}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Delivery address<input name="address" defaultValue={initial?.address} placeholder="Flat, street, area" /></label>
      <label>Diet<select name="diet" defaultValue={initial?.diet}>{DIETS.map((d) => <option key={d}>{d}</option>)}</select></label>
      <label>Default budget (₹)<input name="budget" type="number" min="1" defaultValue={initial?.budget ?? 500} /></label>
      <div className="checks">
        Allergies:
        {ALLERGENS.map((a) => (
          <label key={a}><input type="checkbox" name="allergens" value={a} defaultChecked={initial?.allergens?.includes(a)} />{a.replace('_', ' ')}</label>
        ))}
      </div>
    </>
  );
}

function readProfile(f: FormData) {
  return {
    city: f.get('city'), diet: f.get('diet'), budget: Number(f.get('budget')), allergens: f.getAll('allergens'),
    ...(f.get('address') ? { address: f.get('address') } : {}),
  };
}

function Auth({ onToken }: { onToken: (t: string) => void }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const base = { email: f.get('email'), password: f.get('password') };
      const { token } = await api(`/api/auth/${signup ? 'signup' : 'login'}`, '', 'POST',
        signup ? { ...base, profile: readProfile(f) } : base);
      onToken(token);
    } catch (err: any) {
      setError(err.message);
    }
  }
  return (
    <div className="welcome">
    <section className="pitch">
      <div className="brand">Twiggy Genie</div>
      <h1>Say what you&apos;re craving.</h1>
      <p>Genie finds it, builds your cart and waits for your yes.</p>
      <ul>
        <li>🥜 Skips your allergens</li>
        <li>🥬 Sticks to your diet</li>
        <li>🛵 Tracks your order live</li>
      </ul>
    </section>
    <form className="auth" onSubmit={submit}>
      <h2>{signup ? 'Create your account' : 'Welcome back'}</h2>
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Password (8+ characters)<input name="password" type="password" minLength={8} required /></label>
      {signup && <ProfileFields />}
      {error && <div className="error">{error}</div>}
      <button className="primary">{signup ? 'Create account' : 'Log in'}</button>
      <button type="button" onClick={() => { setSignup(!signup); setError(''); }}>
        {signup ? 'I already have an account' : 'Create a new account'}
      </button>
    </form>
    </div>
  );
}

function CartLines({ cart }: { cart: any }) {
  return (
    <>
      <div className="mute">{cart.restaurant_name}{cart.eta_minutes ? ` · about ${cart.eta_minutes} min` : ''}</div>
      {cart.items.map((i: any) => (
        <div className="line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>
      ))}
      <div className="line total"><span>Total</span><span>₹{cart.total}</span></div>
      {cart.over_budget && <div className="error">Above your usual ₹{cart.budget} budget</div>}
    </>
  );
}

function Tracker({ token, initial }: { token: string; initial: any }) {
  const [order, setOrder] = useState(initial);
  const done = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  useEffect(() => {
    if (done) return;
    const stop = new AbortController();
    (async () => {
      while (!stop.signal.aborted) {
        try {
          const res = await fetch(`/api/orders/${initial.order_id}/stream`, {
            headers: { Authorization: `Bearer ${token}` }, signal: stop.signal,
          });
          if (!res.ok) return;
          await readEvents(res, setOrder);
        } catch { /* reconnect */ }
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return () => stop.abort();
  }, [token, initial.order_id, done]);
  return (
    <div className="card">
      <h2>Order · ₹{order.total}</h2>
      <div className="status">{order.status.replaceAll('_', ' ')}</div>
      {order.status !== 'CANCELLED' && (
        <div className="progress" aria-hidden="true">
          {STAGES.map((stage, n) => <i key={stage} className={n <= STAGES.indexOf(order.status) ? 'on' : ''} />)}
        </div>
      )}
      {order.items.map((i: any) => <div className="mute" key={i.dish_id}>{i.quantity} × {i.name}</div>)}
      {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (
        <button onClick={() => api(`/api/orders/${order.order_id}/cancel`, token, 'POST').then(setOrder).catch((e) => alert(e.message))}>
          Cancel order
        </button>
      )}
    </div>
  );
}

function Genie({ token, logout }: { token: string; logout: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [profile, setProfile] = useState<any>(null);
  const [editing, setEditing] = useState(false);
  const [speak, setSpeak] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api('/api/profile', token).then(setProfile).catch((e) => e.status === 401 && logout());
    api('/api/cart', token).then(setCart).catch(() => {});
    api('/api/orders', token).then((r) => setOrders(r.orders)).catch(() => {});
  }, [token]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [items]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setInput('');
    setItems((l) => [...l, { kind: 'user', text }]);
    let reply = '';
    let streaming = false; // consecutive text deltas extend one bubble
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text }),
      });
      if (res.status === 401) return logout();
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        throw new Error(failure?.error?.message ?? `The server failed or timed out (HTTP ${res.status}). Try again.`);
      }
      await readEvents(res, (e) => {
        if (e.type === 'text') {
          reply += e.delta;
          const extend = streaming;
          streaming = true;
          setItems((l) => {
            const last = l[l.length - 1];
            return extend && last?.kind === 'bot'
              ? [...l.slice(0, -1), { kind: 'bot', text: last.text + e.delta }]
              : [...l, { kind: 'bot', text: e.delta }];
          });
          return;
        }
        streaming = false;
        if (e.type === 'tool_call') setItems((l) => [...l, { kind: 'tool', id: e.id, name: e.name, args: e.args }]);
        if (e.type === 'tool_result') {
          setItems((l) => l.map((i) => (i.kind === 'tool' && i.id === e.id ? { ...i, ok: e.ok, result: e.result } : i)));
        }
        if (e.type === 'preview') setItems((l) => [...l, { kind: 'preview', preview: e.preview }]);
        if (e.type === 'cart') setCart(e.cart);
        if (e.type === 'order') setOrders((o) => [e.order, ...o]);
        if (e.type === 'error') setItems((l) => [...l, { kind: 'error', text: e.message }]);
      });
      if (speak && reply && 'speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(reply));
    } catch (err: any) {
      setItems((l) => [...l, { kind: 'error', text: err.message }]);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return alert('Voice input is not supported in this browser. Try Chrome.');
    const r = new Recognition();
    r.lang = 'en-IN';
    // Voice fills the box; the user still presses Send, so a mis-heard "yes" cannot order.
    r.onresult = (e: any) => setInput(e.results[0][0].transcript);
    r.start();
  }

  const hour = new Date().getHours();
  const meal = hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : hour < 19 ? 'an evening snack' : 'dinner';

  async function saveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      setProfile(await api('/api/profile', token, 'PUT', readProfile(new FormData(e.currentTarget))));
      setEditing(false);
    } catch (err: any) {
      alert(err.message);
    }
  }

  return (
    <>
      <header>
        <h1>Twiggy Genie</h1>
        <div className="row">
          {profile && <span className="mute">{profile.city} · {profile.diet}{profile.allergens.length ? ` · no ${profile.allergens.join(', ')}` : ''}</span>}
          <label className="mute"><input type="checkbox" style={{ width: 'auto' }} checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read aloud</label>
          <button onClick={() => setEditing(!editing)}>Profile</button>
          <button onClick={() => api('/api/chat', token, 'DELETE').then(() => setItems([])).catch(() => {})}>New chat</button>
          <button onClick={logout}>Log out</button>
        </div>
      </header>
      {editing && profile && (
        <form className="auth" onSubmit={saveProfile}>
          <ProfileFields initial={profile} />
          <button className="primary">Save profile</button>
        </form>
      )}
      <div className="layout">
        <main className="chat">
          <div className="log">
            {!items.length && (
              <div className="start">
                <div className="hero">
                  <h2>What sounds good for {meal}?</h2>
                  <p>Type it, say it, or pick one below.</p>
                </div>
                <div className="cravings">
                  {CRAVINGS.map(([icon, label, message]) => (
                    <button key={label} onClick={() => send(message)}><span aria-hidden="true">{icon}</span>{label}</button>
                  ))}
                </div>
                <div className="row">
                  {['Order my usual', 'Kuch spicy chahiye, 300 ke andar'].map((s) => (
                    <button key={s} className="chip" onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {items.map((item, n) => {
              if (item.kind === 'tool') {
                return (
                  <details key={n}>
                    <summary>{item.ok === undefined ? '…' : item.ok ? '✓' : '✗'} {item.name} {JSON.stringify(item.args)}</summary>
                    <pre>{JSON.stringify(item.result, null, 2)}</pre>
                  </details>
                );
              }
              if (item.kind === 'preview') {
                return (
                  <div className="card" key={n}>
                    <h2>Order preview</h2>
                    <CartLines cart={item.preview} />
                    <div className="mute">Deliver to: {item.preview.delivery_address}</div>
                    {item.preview.requires_high_value_confirmation && <div className="error">Large order: you will be asked twice.</div>}
                    {n === items.length - 1 && <button className="primary" disabled={busy} onClick={() => send('yes')}>Yes, place order</button>}
                  </div>
                );
              }
              return <div key={n} className={`msg ${item.kind === 'user' ? 'user' : item.kind === 'error' ? 'error' : ''}`}>{item.text}</div>;
            })}
            {busy && <div className="mute">Genie is working…</div>}
            <div ref={end} />
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <button type="button" onClick={listen} aria-label="Speak">🎤</button>
            <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={500} placeholder="Something spicy under ₹300, no peanuts" />
            <button className="primary" disabled={busy || !input.trim()}>Send</button>
          </form>
        </main>
        <aside>
          <div className="card ticket">
            <h2>Your cart</h2>
            {cart?.items.length ? <CartLines cart={cart} /> : <div className="mute">Your cart is empty.</div>}
          </div>
          {orders.slice(0, 3).map((o) => <Tracker key={o.order_id} token={token} initial={o} />)}
        </aside>
      </div>
    </>
  );
}
