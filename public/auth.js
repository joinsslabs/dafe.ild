/** Sign-in gate. Resolves true when the studio may load; stays out of the way without accounts. */
window.dafeildAuth = (async () => {
  let me;
  try {
    me = await (await fetch("/api/auth/me")).json();
  } catch (_) {
    return true; // app.js reports an unreachable server
  }
  if (!me.accounts) return true;

  // API keys and checkout ids kept in this browser belong to one account only
  const forgetBrowserData = () => Object.keys(localStorage).filter((k) => k.startsWith("dafeild_")).forEach((k) => localStorage.removeItem(k));
  const owner = localStorage.getItem("dafeild_owner");
  if (me.user) {
    if (owner && owner !== me.user.id) forgetBrowserData();
    localStorage.setItem("dafeild_owner", me.user.id);
    window.dafeildPlan = me.user.plan; // the account's plan, as the server knows it
    showAccount(me.user, forgetBrowserData);
    // A session that expires mid-use goes back to the sign-in screen
    const realFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const res = await realFetch(...args);
      if (res.status === 401 && String(args[0]).startsWith("/api/")) location.reload();
      return res;
    };
    return true;
  }
  showSignIn(me.signupOpen);
  return false;
})();

function showSignIn(signupOpen) {
  const screen = document.createElement("div");
  screen.className = "auth-screen";
  screen.innerHTML = `
    <form class="auth-card">
      <h1 class="wordmark" aria-label="Dafeild">dafe<span class="dot-i">ı<svg viewBox="0 0 14 16" aria-hidden="true"><path d="M0 0L14 8L0 16Z"/></svg></span>ld</h1>
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" minlength="8" maxlength="200" autocomplete="current-password" required></label>
      <p class="auth-error" role="alert"></p>
      <button type="submit" class="auth-submit">Sign in</button>
      <button type="button" class="auth-switch">New here? Create an account</button>
    </form>`;
  document.body.appendChild(screen);
  const form = screen.querySelector("form");
  const submit = screen.querySelector(".auth-submit");
  const swap = screen.querySelector(".auth-switch");
  const error = screen.querySelector(".auth-error");
  let mode = "login";
  swap.hidden = !signupOpen;
  swap.onclick = () => {
    mode = mode === "login" ? "signup" : "login";
    submit.textContent = mode === "login" ? "Sign in" : "Create account";
    swap.textContent = mode === "login" ? "New here? Create an account" : "Have an account? Sign in";
    form.password.autocomplete = mode === "login" ? "current-password" : "new-password";
    error.textContent = "";
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.email.value, password: form.password.value })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      location.reload();
    } catch (err) {
      error.textContent = err.message || "Cannot reach the studio server.";
      submit.disabled = false;
    }
  };
}

function showAccount(user, forgetBrowserData) {
  const button = document.getElementById("accountBtn");
  button.hidden = false;
  button.textContent = "👤 Account";
  button.title = user.email;
  const dialog = document.createElement("dialog");
  dialog.className = "auth-card";
  dialog.innerHTML = `
    <p class="auth-email"></p>
    <p class="auth-plan"></p>
    <button type="button" data-act="token">New API token for MCP agents</button>
    <output class="auth-token"></output>
    <button type="button" data-act="logout">Sign out</button>
    <button type="button" data-act="close">Close</button>`;
  dialog.querySelector(".auth-email").textContent = user.email;
  dialog.querySelector(".auth-plan").textContent = `Plan: ${user.plan}`;
  document.body.appendChild(dialog);
  button.onclick = () => dialog.showModal();
  dialog.onclick = async (event) => {
    const act = event.target.dataset.act;
    if (act === "close") dialog.close();
    if (act === "logout") {
      await fetch("/api/auth/logout", { method: "POST" });
      forgetBrowserData();
      location.reload();
    }
    if (act === "token") {
      const { token } = await (await fetch("/api/auth/token", { method: "POST" })).json();
      dialog.querySelector(".auth-token").textContent =
        `Shown once, replaces any earlier token. POST ${location.origin}/api/mcp/rpc with header: Authorization: Bearer ${token}`;
    }
  };
}
