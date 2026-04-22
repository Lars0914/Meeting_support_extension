const MSE_DEFAULT_API_BASE = "https://acyclic-phillip-unpenetratingly.ngrok-free.dev";

async function mseGetApiBase() {
  const { mse_api_base } = await chrome.storage.local.get({ mse_api_base: "" });
  const b = String(mse_api_base || "").trim();
  return b || MSE_DEFAULT_API_BASE;
}

function mseJsonHeaders(base) {
  const h = /** @type {Record<string, string>} */ ({
    "Content-Type": "application/json",
  });
  if (/ngrok-free\.dev|ngrok\.io/i.test(base)) {
    h["ngrok-skip-browser-warning"] = "true";
  }
  return h;
}

async function mseCreateSession(setup) {
  const base = await mseGetApiBase();
  const r = await fetch(`${base}/sessions`, {
    method: "POST",
    headers: mseJsonHeaders(base),
    body: JSON.stringify({
      jobDescription: setup.jobDescription,
      resume: setup.resume,
      extraPrompt: setup.extraPrompt,
    }),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text || `HTTP ${r.status}`;
    try {
      const j = JSON.parse(text);
      if (j.error) msg = String(j.error);
    } catch {
      /* keep msg */
    }
    throw new Error(msg);
  }
  return JSON.parse(text);
}

async function mseStreamRecruiterAnswer(question, onToken, onComplete, onError) {
  try {
    const { mse_ai_session } = await chrome.storage.local.get("mse_ai_session");
    if (!mse_ai_session?.sessionId) {
      onError("No AI session. Close this window, open the extension popup, and press Start again.");
      return;
    }

    const base = await mseGetApiBase();
    const r = await fetch(`${base}/sessions/${mse_ai_session.sessionId}/chat`, {
      method: "POST",
      headers: mseJsonHeaders(base),
      body: JSON.stringify({ question }),
    });

    if (!r.ok || !r.body) {
      onError((await r.text()) || `HTTP ${r.status}`);
      return;
    }

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });

      let sep;
      while ((sep = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, sep).trim();
        buf = buf.slice(sep + 2);
        if (!block.startsWith("data: ")) continue;
        let data;
        try {
          data = JSON.parse(block.slice(6));
        } catch {
          continue;
        }
        if (data.error) {
          onError(String(data.error));
          return;
        }
        if (data.token) onToken(data.token);
      }
    }
  } catch (e) {
    onError(e instanceof Error ? e.message : String(e));
  } finally {
    onComplete();
  }
}
