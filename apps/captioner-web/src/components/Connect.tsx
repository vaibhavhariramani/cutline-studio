import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, backend, detectBackend, type Hello } from "../api";
import { Btn } from "./controls";

type Phase = "detecting" | "offline" | "not-allowed" | "unpaired" | "code" | "ready";

/**
 * Gate for the hosted editor. Finds `captioner serve` on this computer, pairs once with a code shown in the companion's
 * terminal, then renders the app. When the editor is served by the companion itself it renders the app immediately.
 */
export function CompanionGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("detecting");
  const [hello, setHello] = useState<Hello | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const probe = useCallback(async () => {
    clearTimeout(timer.current);
    if (backend().mode === "same-origin") return setPhase("ready");
    const h = await api.hello();
    setHello(h);
    if (!h) {
      setPhase("offline");
      timer.current = setTimeout(probe, 2500); // keep looking until the companion starts
      return;
    }
    if (!h.originAllowed) return setPhase("not-allowed");
    setPhase((p) => (h.paired ? "ready" : p === "code" ? "code" : "unpaired"));
  }, []);

  useEffect(() => {
    detectBackend().then(probe);
    const onUnpaired = () => {
      setPhase("unpaired");
      setCode("");
    };
    addEventListener("captioner:unpaired", onUnpaired);
    return () => {
      clearTimeout(timer.current);
      removeEventListener("captioner:unpaired", onUnpaired);
    };
  }, [probe]);

  if (phase === "ready") return <>{children}</>;

  const origin = location.origin;
  const start = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.pairRequest();
      setPhase("code");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.pairConfirm(code);
      await probe();
    } catch (e) {
      setErr((e as Error).message);
      if (/again/i.test((e as Error).message)) setPhase("unpaired");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid h-full place-items-center px-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-white/10 bg-ink-900 p-6">
        <div className="flex items-center gap-2">
          <div className="grid h-6 w-6 place-items-center rounded bg-accent text-[13px] font-black text-black">C</div>
          <span className="text-sm font-semibold tracking-tight">captioner</span>
        </div>

        {phase === "detecting" && <p className="text-xs text-ink-300">Looking for captioner on this computer…</p>}

        {phase === "offline" && (
          <>
            <h1 className="text-base font-semibold">Connect your computer</h1>
            <p className="text-xs leading-relaxed text-ink-300">
              Transcription and rendering run on <b>your own machine</b>: your videos never leave it and your GPU does the work.
              Start the captioner companion, and this page connects automatically.
            </p>
            <Cmd text={`captioner serve --allow-origin ${origin}`} />
            <p className="text-[11px] text-ink-400">
              First time? Install it from the README (Node.js + one command). If your browser asks to allow access to devices on your
              local network, choose Allow. That's how this page reaches the companion.
            </p>
            <div className="flex items-center gap-2 text-[11px] text-ink-400">
              <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" /> Waiting for {backend().base}
            </div>
          </>
        )}

        {phase === "not-allowed" && (
          <>
            <h1 className="text-base font-semibold">Allow this website</h1>
            <p className="text-xs text-ink-300">
              The companion is running ({hello?.version}) but doesn't trust <b>{origin}</b> yet. Restart it with:
            </p>
            <Cmd text={`captioner serve --allow-origin ${origin}`} />
            <Btn onClick={probe}>Check again</Btn>
          </>
        )}

        {phase === "unpaired" && (
          <>
            <h1 className="text-base font-semibold">Pair this browser</h1>
            <p className="text-xs leading-relaxed text-ink-300">
              Found captioner {hello?.version} on this computer. Pairing makes sure only you can use it from this website.
              A 6-digit code will appear in the companion's terminal window.
            </p>
            <Btn primary disabled={busy} onClick={start}>Pair</Btn>
          </>
        )}

        {phase === "code" && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void confirm();
            }}
          >
            <h1 className="text-base font-semibold">Enter the code</h1>
            <p className="text-xs text-ink-300">Type the 6-digit code shown in the terminal where <code>captioner serve</code> is running.</p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full rounded-md border border-white/15 bg-ink-800 px-3 py-2 text-center font-mono text-2xl tracking-[0.5em]"
              aria-label="Pairing code"
            />
            <div className="flex gap-2">
              <Btn primary disabled={busy || code.length !== 6}>Connect</Btn>
              <Btn onClick={start} disabled={busy}>New code</Btn>
            </div>
          </form>
        )}

        {err && <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{err}</div>}
      </div>
    </div>
  );
}

function Cmd({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md bg-black/50 px-3 py-2 font-mono text-[11px] text-ink-300">
      <span className="min-w-0 flex-1 truncate" title={text}>{text}</span>
      <button
        type="button"
        className="shrink-0 rounded px-2 py-0.5 text-[11px] text-ink-300 hover:bg-white/10"
        onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** Small header chip for the hosted editor: shows the connection and lets the user unpair. */
export function CompanionChip() {
  if (backend().mode !== "companion") return null;
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-ink-300" title={`Running on your computer at ${backend().base}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-accent" /> Your computer
      <button
        className="ml-1 text-ink-400 hover:text-white"
        title="Unpair this browser"
        onClick={() => {
          api.forget();
          dispatchEvent(new Event("captioner:unpaired"));
        }}
      >
        ×
      </button>
    </span>
  );
}
