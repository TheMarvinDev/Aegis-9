/* AEGIS-9 — client-side UI, state, streaming and routing.
   Depends on markdown.js and responses.js. Live answers come from /api/chat
   (the Cloudflare Worker); local responses.js is the fallback. */
(function () {
  'use strict';

  const { escapeHTML, renderMarkdown } = window.AegisMarkdown;
  const { STARTERS, buildResponse } = window.AegisResponses;

  const STORAGE_KEY = 'aegis9.chat.state.v1';
  const ACCOUNT_KEY = 'aegis9.account.v1';
  const CHAT_ENDPOINT = '/api/chat';
  const CONFIG_ENDPOINT = '/api/config';
  const HISTORY_ENDPOINT = '/api/history';
  const TOKEN_KEY = 'aegis9.google.token.v1';
  const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
  const AUTO_PULL_MS = 30000;
  const STATE_SCOPE_PREFIX = 'aegis9.chat.state.v2:';
  const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
  const DEFAULT_MODEL = 'core';
  const STOPPED_EMPTY_TEXT = '*Generation stopped before any output.*';
  const LOCAL_REPLY_NOTE = '> **Local demo reply.** The live Qwen chat is not available here.\n\n';
  const MOBILE_QUERY = '(max-width: 768px)';
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
  const MAX_ATTACH_FILES = 5;
  const MAX_ATTACH_BYTES = 2 * 1024 * 1024;
  const MAX_ATTACH_CHARS = 10000;
  const MAX_ATTACH_TOTAL_CHARS = 30000;
  const GOOGLE_SETUP_URL = 'https://console.cloud.google.com/apis/credentials';

  const MODELS = {
    core: { id: 'core', name: 'AEGIS-9 Core', tag: 'CORE', desc: 'Balanced, structured answers' },
    redline: { id: 'redline', name: 'AEGIS-9 Redline', tag: 'REDLINE', desc: 'Short, direct answers with no filler' },
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    app: $('app'),
    sidebar: $('sidebar'),
    sidebarBackdrop: $('sidebar-backdrop'),
    sidebarToggle: $('sidebar-toggle'),
    sidebarClose: $('sidebar-close'),
    newChatBtn: $('new-chat-btn'),
    chatSearch: $('chat-search'),
    searchClear: $('search-clear'),
    clearHistoryBtn: $('clear-history-btn'),
    chatList: $('chat-list'),
    settingsBtn: $('settings-btn'),
    conversation: $('conversation'),
    modelSelect: $('model-select'),
    modelButton: $('model-button'),
    modelLabel: $('model-label'),
    modelMenu: $('model-menu'),
    composerWrap: $('composer-wrap'),
    composerForm: $('composer-form'),
    promptInput: $('prompt-input'),
    fileInput: $('file-input'),
    attachBtn: $('attach-btn'),
    attachList: $('attach-list'),
    sendBtn: $('send-btn'),
    stopRow: $('stop-row'),
    stopBtn: $('stop-btn'),
    regenerateBtn: $('regenerate-btn'),
    mobileNewChatBtn: $('mobile-new-chat-btn'),
    accountBtn: $('account-btn'),
    sidebarAccount: $('sidebar-account'),
    toast: $('toast'),
    renameDialog: $('rename-dialog'),
    renameForm: $('rename-form'),
    renameInput: $('rename-input'),
    renameCancel: $('rename-cancel'),
    confirmDialog: $('confirm-dialog'),
    confirmForm: $('confirm-form'),
    confirmTitle: $('confirm-title'),
    confirmText: $('confirm-text'),
    confirmOk: $('confirm-ok'),
    confirmCancel: $('confirm-cancel'),
    settingsDialog: $('settings-dialog'),
    settingsClose: $('settings-close'),
    settingsDone: $('settings-done'),
    settingsClear: $('settings-clear'),
    settingsModel: $('settings-model'),
    settingsAccount: $('settings-account'),
    settingsSync: $('settings-sync'),
    authDialog: $('auth-dialog'),
    authTitle: $('auth-title'),
    authBody: $('auth-body'),
    authClose: $('auth-close'),
  };

  const mobileMedia = window.matchMedia(MOBILE_QUERY);

  let account = loadAccount();
  let state = loadState();
  let stream = null;
  let autoFollow = true;
  let toastTimer = null;
  let pendingConfirm = null;
  let renameChatId = null;
  let lastStreamPersist = 0;
  let storageWarned = false;
  let googleClientId = '';
  let googleScriptPromise = null;
  let pendingFiles = [];
  let applyingRemote = false;
  let syncTimer = null;
  let syncInFlight = false;
  let syncAgain = false;
  let syncState = 'idle';
  let lastPullAt = 0;
  let expiredToastShown = false;
  let tokenRequestPromise = null;

  /* ------------------------------------------------------------------ helpers */

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function icon(name, extraClass) {
    return '<svg class="icon ' + (extraClass || '') + '" aria-hidden="true" focusable="false"><use href="#i-' + name + '"></use></svg>';
  }

  function markShellInner() {
    return (
      '<span class="mark-fallback">' +
        '<svg class="mark-svg" viewBox="0 0 128 128" aria-hidden="true" focusable="false"><use href="#i-mark"></use></svg>' +
      '</span>' +
      '<img class="mark-img" src="assets/aegis-mark.svg" alt="" draggable="false" ' +
        'onload="this.parentElement.classList.add(\'has-img\')" onerror="this.remove()">'
    );
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function freshState() {
    return { chats: [], activeChatId: null, model: DEFAULT_MODEL, sidebarCollapsed: false, search: '', deleted: {} };
  }

  function deriveTitle(text) {
    const clean = String(text || '').replace(/[#*_`>\[\]()]/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return 'New chat';
    return clean.length > 44 ? clean.slice(0, 43).trimEnd() + '…' : clean;
  }

  function sortedChats() {
    return [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function activeChat() {
    return state.chats.find((chat) => chat.id === state.activeChatId) || null;
  }

  function currentModelId() {
    const chat = activeChat();
    return MODELS[chat ? chat.model : state.model] ? (chat ? chat.model : state.model) : DEFAULT_MODEL;
  }

  function isMobile() { return mobileMedia.matches; }

  /* --------------------------------------------------------------- local state */

  function sanitizeChat(raw, fallbackModel) {
    if (!raw || typeof raw !== 'object') return null;
    const messages = [];
    for (const item of Array.isArray(raw.messages) ? raw.messages : []) {
      if (!item || typeof item !== 'object') continue;
      if (item.role !== 'user' && item.role !== 'assistant') continue;
      if (typeof item.content !== 'string') continue;
      const wasStreaming = Boolean(item.streaming);
      if (item.role === 'assistant' && wasStreaming && !item.content.trim()) continue;

      const message = {
        id: typeof item.id === 'string' && item.id ? item.id : uid(),
        role: item.role,
        content: item.content,
        createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
      };
      if (item.role === 'assistant') {
        message.model = MODELS[item.model] ? item.model : fallbackModel;
        if (item.failed) message.failed = true;
        if (item.stopped || wasStreaming) message.stopped = true;
        if (item.feedback === 'up' || item.feedback === 'down') message.feedback = item.feedback;
      }
      if (item.role === 'user' && Array.isArray(item.attachments)) {
        const attachments = [];
        let total = 0;
        for (const rawFile of item.attachments) {
          if (!rawFile || typeof rawFile !== 'object') continue;
          if (typeof rawFile.name !== 'string' || typeof rawFile.content !== 'string') continue;
          const content = rawFile.content.slice(0, MAX_ATTACH_CHARS * 2);
          if (total + content.length > MAX_ATTACH_TOTAL_CHARS + 10000) continue;
          total += content.length;
          attachments.push({
            name: rawFile.name.slice(0, 80) || 'file',
            size: Number.isFinite(rawFile.size) ? rawFile.size : content.length,
            content,
            truncated: Boolean(rawFile.truncated),
          });
          if (attachments.length >= MAX_ATTACH_FILES) break;
        }
        if (attachments.length) message.attachments = attachments;
      }
      messages.push(message);
    }
    if (!messages.length) return null;

    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
    const firstUser = messages.find((message) => message.role === 'user');
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 80) : deriveTitle(firstUser ? firstUser.content : 'New chat'),
      createdAt,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt,
      model: MODELS[raw.model] ? raw.model : fallbackModel,
      messages,
    };
  }

  function accountScope(acc) {
    if (!acc) return '';
    const id = String(acc.email || acc.sub || '').trim().toLowerCase();
    return (acc.provider === 'google' ? 'g:' : 'e:') + id;
  }

  function stateKeyFor(acc) {
    const scope = accountScope(acc);
    return scope ? STATE_SCOPE_PREFIX + scope : STORAGE_KEY;
  }

  function readKey(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function parseStoredState(raw) {
    const base = freshState();
    if (!raw) return base;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return base;

      const storedModel = MODELS[parsed.model] ? parsed.model : DEFAULT_MODEL;
      const chats = [];
      const seen = new Set();
      for (const item of Array.isArray(parsed.chats) ? parsed.chats : []) {
        const chat = sanitizeChat(item, storedModel);
        if (!chat || seen.has(chat.id)) continue;
        seen.add(chat.id);
        chats.push(chat);
      }
      const deleted = {};
      if (parsed.deleted && typeof parsed.deleted === 'object' && !Array.isArray(parsed.deleted)) {
        for (const [id, at] of Object.entries(parsed.deleted)) {
          if (typeof id === 'string' && id && Number.isFinite(at)) deleted[id] = at;
        }
      }
      const active = chats.find((chat) => chat.id === parsed.activeChatId) || null;
      return {
        chats,
        activeChatId: active ? active.id : null,
        model: active ? active.model : storedModel,
        sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
        search: '',
        deleted,
      };
    } catch (error) {
      return base;
    }
  }

  function loadState() {
    const key = stateKeyFor(account);
    let raw = readKey(key);
    if (!raw && account) {
      const legacy = readKey(STORAGE_KEY);
      if (legacy) {
        raw = legacy;
        try {
          localStorage.setItem(key, legacy);
          localStorage.removeItem(STORAGE_KEY);
        } catch (error) { /* ignore */ }
      }
    }
    return parseStoredState(raw);
  }

  function persist() {
    try {
      localStorage.setItem(stateKeyFor(account), JSON.stringify({
        chats: state.chats,
        activeChatId: state.activeChatId,
        model: state.model,
        sidebarCollapsed: state.sidebarCollapsed,
        deleted: state.deleted || {},
      }));
    } catch (error) {
      if (!storageWarned) {
        storageWarned = true;
        showToast('Could not save. Browser storage is unavailable or full.');
      }
    }
    if (!applyingRemote) scheduleSync();
  }

  /* -------------------------------------------------------------------- account */

  const GOOGLE_G_SVG =
    '<svg class="google-g" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
      '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
      '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
      '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>' +
    '</svg>';

  function loadAccount() {
    try {
      const raw = localStorage.getItem(ACCOUNT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
      const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
      if (!email) return null;
      return {
        name: name || email.split('@')[0],
        email,
        picture: typeof parsed.picture === 'string' ? parsed.picture : '',
        provider: parsed.provider === 'google' ? 'google' : 'email',
        sub: parsed.provider === 'google' && typeof parsed.sub === 'string' ? parsed.sub : '',
      };
    } catch (error) {
      return null;
    }
  }

  function saveAccount() {
    try {
      if (account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
      else localStorage.removeItem(ACCOUNT_KEY);
    } catch (error) { /* ignore */ }
  }

  /* --------------------------------------------------------------- cloud sync */

  function saveGoogleToken(accessToken, expiresIn) {
    const seconds = Number(expiresIn);
    const lifetime = Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
    try {
      localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: accessToken, expiresAt: Date.now() + lifetime * 1000 }));
    } catch (error) { /* ignore */ }
  }

  function readGoogleTokenRecord() {
    try {
      const raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.token !== 'string' || !parsed.token) return null;
      if (!Number.isFinite(parsed.expiresAt) || parsed.expiresAt <= Date.now() + 30000) {
        localStorage.removeItem(TOKEN_KEY);
        return null;
      }
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function loadGoogleToken() {
    const record = readGoogleTokenRecord();
    return record ? record.token : '';
  }

  function clearGoogleToken() {
    try { localStorage.removeItem(TOKEN_KEY); } catch (error) { /* ignore */ }
  }

  function requestGoogleAccessToken(promptValue) {
    if (tokenRequestPromise) return tokenRequestPromise;
    if (!googleClientId) return Promise.resolve(null);
    tokenRequestPromise = loadGoogleScript().then((ready) => new Promise((resolve) => {
      const oauth2 = ready && window.google && window.google.accounts ? window.google.accounts.oauth2 : null;
      if (!oauth2 || typeof oauth2.initTokenClient !== 'function') { resolve(null); return; }
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        tokenRequestPromise = null;
        resolve(value);
      };
      const client = oauth2.initTokenClient({
        client_id: googleClientId,
        scope: 'openid email profile',
        callback: (response) => {
          if (!response || response.error || !response.access_token) { finish(null); return; }
          finish({ accessToken: response.access_token, expiresIn: response.expires_in });
        },
        error_callback: () => finish(null),
      });
      try {
        client.requestAccessToken(promptValue ? { prompt: promptValue } : {});
      } catch (error) {
        finish(null);
      }
    }));
    return tokenRequestPromise;
  }

  async function getFreshGoogleToken(force) {
    const record = readGoogleTokenRecord();
    if (record && !force && record.expiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MS) return record.token;
    if (!googleClientId) return record ? record.token : '';
    const renewed = await requestGoogleAccessToken('');
    if (renewed) {
      saveGoogleToken(renewed.accessToken, renewed.expiresIn);
      expiredToastShown = false;
      return renewed.accessToken;
    }
    return record ? record.token : '';
  }

  function markDeleted(ids) {
    if (!state.deleted || typeof state.deleted !== 'object') state.deleted = {};
    const now = Date.now();
    for (const id of ids) {
      if (typeof id === 'string' && id) state.deleted[id] = now;
    }
  }

  function mergeStates(a, b) {
    const first = a || freshState();
    const second = b || freshState();
    const chats = new Map();
    const addChat = (chat) => {
      if (!chat || typeof chat.id !== 'string' || !chat.id) return;
      const prev = chats.get(chat.id);
      if (!prev || chat.updatedAt >= prev.updatedAt) chats.set(chat.id, chat);
    };
    (first.chats || []).forEach(addChat);
    (second.chats || []).forEach(addChat);

    const deleted = {};
    const addDeleted = (source) => {
      if (!source || typeof source !== 'object') return;
      for (const [id, at] of Object.entries(source)) {
        if (!id || !Number.isFinite(at)) continue;
        if (!deleted[id] || at > deleted[id]) deleted[id] = at;
      }
    };
    addDeleted(first.deleted);
    addDeleted(second.deleted);
    for (const [id, at] of Object.entries(deleted)) {
      const chat = chats.get(id);
      if (chat && chat.updatedAt <= at) chats.delete(id);
    }

    const list = [...chats.values()];
    let activeId = null;
    if (first.activeChatId && chats.has(first.activeChatId)) activeId = first.activeChatId;
    else if (second.activeChatId && chats.has(second.activeChatId)) activeId = second.activeChatId;
    const fallbackModel = MODELS[first.model] ? first.model : DEFAULT_MODEL;
    return {
      chats: list,
      activeChatId: activeId,
      model: activeId && chats.get(activeId).model ? chats.get(activeId).model : fallbackModel,
      sidebarCollapsed: Boolean(first.sidebarCollapsed),
      search: '',
      deleted,
    };
  }

  function syncSummaryText() {
    if (!account) return 'Off · sign in with Google to sync';
    if (account.provider !== 'google') return 'This browser only';
    if (!loadGoogleToken()) return 'Paused · reconnect Google';
    if (syncState === 'syncing') return 'Syncing…';
    if (syncState === 'error') return 'Sync failed · will retry';
    return 'On with Google';
  }

  function syncStatusText() {
    if (!account) return '';
    if (account.provider !== 'google') return 'Chats stay in this browser. Sign in with Google to sync them across devices.';
    if (!loadGoogleToken()) return 'Sync is paused. Click “Reconnect Google” to load and save your chats on this account.';
    if (syncState === 'syncing') return 'Syncing chats…';
    if (syncState === 'error') return 'Sync failed. Your chats are saved in this browser. It will try again when you return or send a message.';
    return 'Chats sync to your Google account. Sign in with the same Google account on any device to see them.';
  }

  function updateSyncUI() {
    const note = $('auth-sync-note');
    if (note) note.textContent = syncStatusText();
    const hasToken = Boolean(account && account.provider === 'google' && loadGoogleToken());
    const reconnect = $('google-reconnect-btn');
    if (reconnect) reconnect.hidden = hasToken;
    const syncBtn = $('sync-now-btn');
    if (syncBtn) syncBtn.disabled = !hasToken || syncState === 'syncing';
    if (els.settingsSync) els.settingsSync.textContent = syncSummaryText();
  }

  function scheduleSync(delay) {
    if (!account || account.provider !== 'google') return;
    if (applyingRemote) return;
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(() => {
      syncTimer = null;
      if (stream) { scheduleSync(1500); return; }
      syncHistory();
    }, typeof delay === 'number' ? delay : 1800);
  }

  function applyServerState(data) {
    const model = state.model;
    const serverChats = [];
    const seen = new Set();
    for (const raw of data.chats) {
      const chat = sanitizeChat(raw, model);
      if (!chat || seen.has(chat.id)) continue;
      seen.add(chat.id);
      serverChats.push(chat);
    }
    const serverDeleted = {};
    if (data.deleted && typeof data.deleted === 'object' && !Array.isArray(data.deleted)) {
      for (const [id, at] of Object.entries(data.deleted)) {
        if (typeof id === 'string' && id && Number.isFinite(at)) serverDeleted[id] = at;
      }
    }

    const merged = new Map();
    const add = (chat) => {
      const prev = merged.get(chat.id);
      if (!prev || chat.updatedAt > prev.updatedAt) merged.set(chat.id, chat);
    };
    serverChats.forEach(add);
    for (const chat of state.chats) {
      if (serverDeleted[chat.id] && serverDeleted[chat.id] >= chat.updatedAt) continue;
      add(chat);
    }
    const chats = [...merged.values()].filter((chat) => !(serverDeleted[chat.id] && serverDeleted[chat.id] >= chat.updatedAt));

    let activeId = state.activeChatId;
    if (!chats.some((chat) => chat.id === activeId)) {
      chats.sort((a, b) => b.updatedAt - a.updatedAt);
      activeId = chats.length ? chats[0].id : null;
    }
    const active = chats.find((chat) => chat.id === activeId) || null;
    const before = JSON.stringify({ chats: state.chats, deleted: state.deleted || {}, active: state.activeChatId });
    const after = JSON.stringify({ chats, deleted: serverDeleted, active: activeId });
    state.chats = chats;
    state.deleted = serverDeleted;
    state.activeChatId = activeId;
    state.model = active ? active.model : model;
    if (before === after) return;

    applyingRemote = true;
    persist();
    applyingRemote = false;
    renderAll();
    if (active && autoFollow) scrollToBottom();
  }

  async function syncHistory() {
    if (!account || account.provider !== 'google') return;
    if (syncInFlight) { syncAgain = true; return; }
    if (stream) { scheduleSync(1500); return; }
    const startedFor = account;

    syncInFlight = true;
    syncState = 'syncing';
    updateSyncUI();
    try {
      let token = await getFreshGoogleToken(false);
      if (account !== startedFor) return;
      if (!token) {
        syncState = 'expired';
        if (!expiredToastShown) {
          expiredToastShown = true;
          showToast('Google sign-in needs a refresh. Reconnect Google in your account to sync chats.');
        }
        return;
      }
      const postHistory = (value) => fetch(HISTORY_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: 'Bearer ' + value,
        },
        body: JSON.stringify({ chats: state.chats, deleted: state.deleted || {} }),
      });
      let response = await postHistory(token);
      if (response.status === 401) {
        clearGoogleToken();
        token = await getFreshGoogleToken(true);
        if (account !== startedFor) return;
        if (token) response = await postHistory(token);
      }
      if (account !== startedFor) return;
      if (response.status === 401) {
        clearGoogleToken();
        syncState = 'expired';
        if (!expiredToastShown) {
          expiredToastShown = true;
          showToast('Google sign-in needs a refresh. Reconnect Google in your account to sync chats.');
        }
        return;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !Array.isArray(data.chats)) throw new Error('sync failed');
      if (stream) {
        syncAgain = true;
      } else {
        applyServerState(data);
        syncState = 'synced';
      }
    } catch (error) {
      syncState = 'error';
    } finally {
      syncInFlight = false;
      updateSyncUI();
      if (syncAgain) {
        syncAgain = false;
        scheduleSync(1200);
      }
    }
  }

  function pullSync() {
    if (!account || account.provider !== 'google' || stream) return;
    if (document.visibilityState === 'hidden') return;
    const now = Date.now();
    if (now - lastPullAt < 20000) return;
    lastPullAt = now;
    syncHistory();
  }

  function initialsFor(value) {
    const clean = String(value || '').trim();
    if (!clean) return '?';
    const parts = clean.split(/[\s._-]+/).filter(Boolean);
    const first = Array.from(parts[0] || clean)[0] || '?';
    const last = parts.length > 1 ? (Array.from(parts[parts.length - 1])[0] || '') : '';
    return (first + last).toUpperCase();
  }

  function firstNameFor(acc) {
    const name = String(acc && acc.name || '').trim();
    return name ? name.split(/\s+/)[0] : '';
  }

  function pfpInner(acc) {
    const initials = escapeHTML(initialsFor(acc.name || acc.email));
    const picture = acc.picture
      ? '<img class="pfp-img" src="' + escapeHTML(acc.picture) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">'
      : '';
    return picture + '<span class="pfp-initials">' + initials + '</span>';
  }

  function pfpHTML(acc, extraClass) {
    return '<span class="pfp ' + (extraClass || '') + '" aria-hidden="true">' + pfpInner(acc) + '</span>';
  }

  function renderAccountUI() {
    if (els.sidebarAccount) {
      if (account) {
        els.sidebarAccount.innerHTML =
          '<div class="account-row">' +
            '<button class="account-main" type="button" data-account-action="open" title="Account">' +
              pfpHTML(account) +
              '<span class="account-meta">' +
                '<span class="account-name">' + escapeHTML(account.name) + '</span>' +
                '<span class="account-mail">' + escapeHTML(account.email) + '</span>' +
              '</span>' +
            '</button>' +
            '<button class="chat-action-btn" type="button" data-account-action="signout" aria-label="Sign out" title="Sign out">' + icon('logout') + '</button>' +
          '</div>';
      } else {
        els.sidebarAccount.innerHTML =
          '<button class="account-main" type="button" data-account-action="open" title="Sign up or log in">' +
            '<span class="pfp account-pfp-icon" aria-hidden="true">' + icon('person') + '</span>' +
            '<span class="account-meta">' +
              '<span class="account-name">Sign up or log in</span>' +
              '<span class="account-mail">Use Google or email</span>' +
            '</span>' +
          '</button>';
      }
    }

    if (els.accountBtn) {
      els.accountBtn.classList.toggle('has-account', Boolean(account));
      if (account) {
        els.accountBtn.innerHTML = pfpHTML(account);
        els.accountBtn.setAttribute('aria-label', 'Account: ' + account.name);
        els.accountBtn.title = 'Account';
      } else {
        els.accountBtn.innerHTML = icon('person') + '<span class="account-btn-label">Sign up</span>';
        els.accountBtn.setAttribute('aria-label', 'Sign up or log in');
        els.accountBtn.title = 'Sign up or log in';
      }
    }

    if (els.settingsAccount) els.settingsAccount.textContent = account ? account.email : 'Guest';
    if (typeof updateSyncUI === 'function') updateSyncUI();
  }

  function refreshAccountUI() {
    const chat = activeChat();
    const atBottom = !chat || isNearBottom();
    renderAccountUI();
    renderConversation();
    renderComposerState();
    if (chat && atBottom) scrollToBottom();
  }

  function setAccount(next, toastText) {
    const old = account;
    if (!next) return;
    if (!old) {
      const merged = mergeStates(state, parseStoredState(readKey(stateKeyFor(next))));
      account = next;
      saveAccount();
      state = merged;
      try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* ignore */ }
      applyingRemote = true;
      persist();
      applyingRemote = false;
    } else {
      account = next;
      saveAccount();
      state = parseStoredState(readKey(stateKeyFor(account)));
    }
    if (els.authDialog && els.authDialog.open) els.authDialog.close();
    renderAll();
    renderAccountUI();
    updateSyncUI();
    if (toastText) showToast(toastText);
  }

  function signOut() {
    if (!account) return;
    persist();
    window.clearTimeout(syncTimer);
    syncTimer = null;
    if (account.provider === 'google') clearGoogleToken();
    account = null;
    saveAccount();
    syncState = 'idle';
    expiredToastShown = false;
    state = loadState();
    if (els.authDialog && els.authDialog.open) els.authDialog.close();
    renderAll();
    renderAccountUI();
    updateSyncUI();
    showToast('Signed out');
  }

  function authNotice(message) {
    const error = $('auth-error');
    if (!error) {
      if (message) showToast(message);
      return;
    }
    error.hidden = !message;
    error.textContent = message || '';
  }

  function googleSetupNoteHTML() {
    if (googleClientId) return '';
    return (
      '<p class="auth-google-note">Google sign-in is not set up yet. Create a Google OAuth client ID, add this site to its authorized JavaScript origins, then add it as GOOGLE_CLIENT_ID in the Cloudflare Worker settings. ' +
      '<a href="' + GOOGLE_SETUP_URL + '" target="_blank" rel="noopener">Open Google Cloud credentials</a>. You can sign up with email below now.</p>'
    );
  }

  function updateGoogleSetupNote() {
    const slot = $('auth-google-note-slot');
    if (slot) slot.innerHTML = googleSetupNoteHTML();
  }

  function renderAuthBody() {
    if (!els.authBody) return;
    if (account) {
      const isGoogle = account.provider === 'google';
      els.authTitle.textContent = 'Your account';
      els.authBody.innerHTML =
        '<div class="auth-profile">' + pfpHTML(account) +
          '<div class="auth-profile-meta">' +
            '<span class="auth-profile-name">' + escapeHTML(account.name) + '</span>' +
            '<span class="auth-profile-mail">' + escapeHTML(account.email) + '</span>' +
            '<span class="auth-provider">Signed in with ' + (isGoogle ? 'Google' : 'email') + '</span>' +
          '</div>' +
        '</div>' +
        '<p class="modal-note auth-sync-note" id="auth-sync-note">' + escapeHTML(syncStatusText()) + '</p>' +
        '<div class="auth-sync-actions">' +
          (isGoogle
            ? '<button class="btn btn-ghost" id="google-reconnect-btn" type="button">Reconnect Google</button>' +
              '<button class="btn btn-ghost" id="sync-now-btn" type="button">Sync now</button>'
            : '<button class="btn btn-ghost" id="google-use-btn" type="button">Sign in with Google to sync</button>') +
        '</div>' +
        '<div class="modal-actions">' +
          '<button class="btn btn-danger-ghost" id="signout-btn" type="button">Sign out</button>' +
          '<button class="btn btn-primary" id="auth-done-btn" type="button">Done</button>' +
        '</div>';
      updateSyncUI();
      return;
    }

    els.authTitle.textContent = 'Sign up or log in';
    els.authBody.innerHTML =
      '<p class="modal-text">Use Google to save your chats to your account and open them on any device. Email keeps your profile in this browser only.</p>' +
      '<button class="btn-google" id="google-signin-btn" type="button">' + GOOGLE_G_SVG + '<span>Sign up with Google</span></button>' +
      '<div id="auth-google-note-slot">' + googleSetupNoteHTML() + '</div>' +
      '<div class="auth-divider"><span>or use your email</span></div>' +
      '<form class="auth-form" id="email-auth-form" novalidate>' +
        '<label class="auth-label" for="auth-name">Name</label>' +
        '<input class="modal-input" id="auth-name" type="text" maxlength="60" autocomplete="name" placeholder="Your name" />' +
        '<label class="auth-label" for="auth-email">Email</label>' +
        '<input class="modal-input" id="auth-email" type="email" maxlength="120" autocomplete="email" placeholder="you@example.com" required />' +
        '<p class="auth-error" id="auth-error" role="alert" hidden></p>' +
        '<button class="btn btn-primary auth-submit" type="submit">Continue with email</button>' +
      '</form>' +
      '<p class="modal-note auth-note">Google sign-in syncs your chats and keeps a sign-in token in this browser until it expires. Email sign-up is saved in this browser only. Your picture comes from Gravatar, or a generated avatar if you have none.</p>';
  }

  function openAccountDialog() {
    if (!els.authDialog) return;
    renderAuthBody();
    if (!els.authDialog.open) els.authDialog.showModal();
  }

  function gravatarURL(email) {
    const clean = String(email || '').trim().toLowerCase();
    try {
      if (window.crypto && window.crypto.subtle && typeof window.TextEncoder === 'function' && window.isSecureContext) {
        const bytes = new window.TextEncoder().encode(clean);
        return window.crypto.subtle.digest('SHA-256', bytes)
          .then((buffer) => {
            const hex = Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
            return 'https://www.gravatar.com/avatar/' + hex + '?s=128&d=identicon&r=g';
          })
          .catch(() => '');
      }
    } catch (error) { /* ignore */ }
    return Promise.resolve('');
  }

  function handleEmailAuthSubmit(event) {
    event.preventDefault();
    const nameInput = $('auth-name');
    const emailInput = $('auth-email');
    const email = emailInput ? emailInput.value.trim() : '';
    const name = nameInput ? nameInput.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
      authNotice('Enter a valid email address, like you@example.com.');
      if (emailInput) emailInput.focus();
      return;
    }
    authNotice('');
    const submit = event.target.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    gravatarURL(email).then((picture) => {
      const displayName = name || email.split('@')[0];
      setAccount({ name: displayName, email, picture, provider: 'email' }, 'Signed in as ' + displayName);
    });
  }

  function loadGoogleScript() {
    if (window.google && window.google.accounts) return Promise.resolve(true);
    if (googleScriptPromise) return googleScriptPromise;
    googleScriptPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = GOOGLE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(Boolean(window.google && window.google.accounts));
      script.onerror = () => { googleScriptPromise = null; resolve(false); };
      document.head.appendChild(script);
    });
    return googleScriptPromise;
  }

  function completeGoogleSignIn(info, accessToken, expiresIn) {
    const email = info && typeof info.email === 'string' ? info.email.trim() : '';
    if (!email) {
      authNotice('Could not read your Google profile. Try again.');
      return;
    }
    const displayName = typeof info.name === 'string' && info.name.trim() ? info.name.trim() : email.split('@')[0];
    const next = {
      name: displayName,
      email,
      picture: typeof info.picture === 'string' ? info.picture : '',
      provider: 'google',
      sub: typeof info.sub === 'string' ? info.sub : '',
    };
    const old = account;
    const sameEmail = Boolean(old && old.provider === 'google' && old.email && old.email.toLowerCase() === email.toLowerCase());
    const sameGoogle = Boolean(old && old.provider === 'google' && ((old.sub && next.sub && old.sub === next.sub) || sameEmail));

    if (sameGoogle) {
      account = next;
      saveAccount();
      saveGoogleToken(accessToken, expiresIn);
      expiredToastShown = false;
      if (els.authDialog && els.authDialog.open) els.authDialog.close();
      renderAccountUI();
      updateSyncUI();
      showToast('Google reconnected');
      syncHistory();
      return;
    }

    if (!old || old.provider === 'email') {
      // Move the chats from this browser (guest or email profile) into the Google account.
      if (!old) persist();
      const stored = parseStoredState(readKey(stateKeyFor(next)));
      const merged = mergeStates(state, stored);
      account = next;
      saveAccount();
      saveGoogleToken(accessToken, expiresIn);
      expiredToastShown = false;
      state = merged;
      if (!old) {
        try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* ignore */ }
      }
      applyingRemote = true;
      persist();
      applyingRemote = false;
      if (els.authDialog && els.authDialog.open) els.authDialog.close();
      renderAll();
      renderAccountUI();
      updateSyncUI();
      showToast('Signed in as ' + displayName);
      syncHistory();
      return;
    }

    // A different Google account: keep each account's chats separate.
    account = next;
    saveAccount();
    saveGoogleToken(accessToken, expiresIn);
    expiredToastShown = false;
    state = parseStoredState(readKey(stateKeyFor(account)));
    if (els.authDialog && els.authDialog.open) els.authDialog.close();
    renderAll();
    renderAccountUI();
    updateSyncUI();
    showToast('Signed in as ' + displayName);
    syncHistory();
  }

  function startGoogleSignIn() {
    authNotice('');
    if (!googleClientId) {
      updateGoogleSetupNote();
      authNotice('Google sign-in is not set up yet. Follow the short steps under the button, or use your email below.');
      return;
    }
    const button = document.querySelector('#google-signin-btn, #google-reconnect-btn, #google-use-btn');
    if (button) button.disabled = true;
    const resetButton = () => { if (button) button.disabled = false; };
    requestGoogleAccessToken('select_account').then((result) => {
      if (!result) {
        resetButton();
        authNotice('Google sign-in was cancelled, failed or the popup was blocked. Try again.');
        return;
      }
      const accessToken = result.accessToken;
      const expiresIn = result.expiresIn;
      fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: 'Bearer ' + accessToken },
      })
        .then((res) => {
          if (!res.ok) throw new Error('bad status');
          return res.json();
        })
        .then((info) => {
          if (!info || typeof info.email !== 'string' || !info.email) throw new Error('no email');
          completeGoogleSignIn(info, accessToken, expiresIn);
        })
        .catch(() => {
          resetButton();
          authNotice('Could not read your Google profile. Try again.');
        });
    });
  }

  function loadConfig() {
    fetch(CONFIG_ENDPOINT, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.googleClientId === 'string') {
          googleClientId = data.googleClientId.trim();
          if (googleClientId) loadGoogleScript();
          updateGoogleSetupNote();
          if (googleClientId && account && account.provider === 'google') {
            syncState = 'idle';
            syncHistory();
          }
        }
      })
      .catch(() => { /* local static preview has no Worker */ });
  }

  /* ---------------------------------------------------------------------- toast */

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), 2300);
  }

  /* -------------------------------------------------------------------- sidebar */

  function updateSidebarToggle() {
    const mobile = isMobile();
    const visible = mobile ? els.app.classList.contains('sidebar-open') : !els.app.classList.contains('sidebar-collapsed');
    const label = mobile ? (visible ? 'Close sidebar' : 'Open sidebar') : (visible ? 'Collapse sidebar' : 'Expand sidebar');
    els.sidebarToggle.setAttribute('aria-expanded', String(visible));
    els.sidebarToggle.setAttribute('aria-label', label);
    els.sidebarToggle.title = label;
  }

  function applySidebarState() {
    els.app.classList.remove('sidebar-open');
    if (isMobile()) {
      els.app.classList.remove('sidebar-collapsed');
    } else {
      els.app.classList.toggle('sidebar-collapsed', Boolean(state.sidebarCollapsed));
    }
    updateSidebarToggle();
  }

  function openMobileSidebar() {
    closeModelMenu();
    els.app.classList.add('sidebar-open');
    updateSidebarToggle();
  }

  function closeMobileSidebar() {
    if (!els.app.classList.contains('sidebar-open')) return;
    els.app.classList.remove('sidebar-open');
    updateSidebarToggle();
  }

  function toggleSidebar() {
    if (isMobile()) {
      if (els.app.classList.contains('sidebar-open')) closeMobileSidebar();
      else openMobileSidebar();
      return;
    }
    state.sidebarCollapsed = !state.sidebarCollapsed;
    els.app.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    updateSidebarToggle();
    persist();
  }

  function chatItemHTML(chat) {
    const active = chat.id === state.activeChatId;
    const title = escapeHTML(chat.title || 'Untitled chat');
    return (
      '<div class="chat-item' + (active ? ' active' : '') + '" data-chat-id="' + escapeHTML(chat.id) + '">' +
        '<button class="chat-select" type="button" data-action="open-chat"' + (active ? ' aria-current="true"' : '') + ' title="' + title + '">' +
          icon('chat') +
          '<span class="chat-title">' + title + '</span>' +
        '</button>' +
        '<span class="chat-actions">' +
          '<button class="chat-action-btn" type="button" data-action="rename-chat" aria-label="Rename chat: ' + title + '" title="Rename chat">' + icon('pencil') + '</button>' +
          '<button class="chat-action-btn danger" type="button" data-action="delete-chat" aria-label="Delete chat: ' + title + '" title="Delete chat">' + icon('trash') + '</button>' +
        '</span>' +
      '</div>'
    );
  }

  function sidebarEmptyHTML(kind, query) {
    if (kind === 'search') {
      const shown = String(query || '').slice(0, 48);
      return (
        '<div class="sidebar-empty">' + icon('search') +
          '<span><strong>No matches</strong>No chat matches “' + escapeHTML(shown) + '”. Try a shorter search or clear it.</span>' +
        '</div>'
      );
    }
    return (
      '<div class="sidebar-empty">' + icon('chat') +
        '<span><strong>No chats yet</strong>Start a new chat and it will appear here.</span>' +
      '</div>'
    );
  }

  function renderChatList() {
    const query = state.search.trim().toLowerCase();
    let chats = sortedChats();
    els.clearHistoryBtn.disabled = state.chats.length === 0;
    if (els.settingsClear) els.settingsClear.disabled = state.chats.length === 0;

    if (query) {
      chats = chats.filter((chat) =>
        chat.title.toLowerCase().includes(query) ||
        chat.messages.some((message) => message.content.toLowerCase().includes(query))
      );
    }

    if (!state.chats.length) {
      els.chatList.innerHTML = sidebarEmptyHTML('empty', '');
      return;
    }
    if (!chats.length) {
      els.chatList.innerHTML = sidebarEmptyHTML('search', state.search.trim());
      return;
    }

    els.chatList.innerHTML = '<div class="chat-list-inner">' + chats.map(chatItemHTML).join('') + '</div>';
  }

  function setSearch(value, options) {
    state.search = value;
    els.chatSearch.value = value;
    els.searchClear.hidden = value.length === 0;
    renderChatList();
    if (options && options.focus) els.chatSearch.focus({ preventScroll: true });
  }

  /* --------------------------------------------------------------------- topbar */

  function renderModelMenu() {
    els.modelMenu.innerHTML = Object.values(MODELS).map((model) =>
      '<button class="model-option" type="button" role="menuitemradio" aria-checked="false" data-model="' + model.id + '">' +
        '<span class="model-option-glyph" aria-hidden="true"><svg class="mark-svg" viewBox="0 0 128 128"><use href="#i-mark"></use></svg></span>' +
        '<span class="model-option-text">' +
          '<span class="model-option-name">' + escapeHTML(model.name) + '</span>' +
          '<span class="model-option-desc">' + escapeHTML(model.desc) + '</span>' +
        '</span>' +
        icon('check', 'icon-check') +
      '</button>'
    ).join('') + '<div class="model-menu-foot">Qwen via Cloudflare</div>';
  }

  function renderTopbar() {
    const model = MODELS[currentModelId()] || MODELS[DEFAULT_MODEL];
    els.modelLabel.textContent = model.name;
    els.modelMenu.querySelectorAll('.model-option').forEach((button) => {
      button.setAttribute('aria-checked', String(button.dataset.model === model.id));
    });
    if (els.settingsModel) els.settingsModel.textContent = model.name;
    updateSidebarToggle();
  }

  function openModelMenu() {
    els.modelMenu.hidden = false;
    els.modelButton.setAttribute('aria-expanded', 'true');
    const current = els.modelMenu.querySelector('.model-option[aria-checked="true"]') || els.modelMenu.querySelector('.model-option');
    if (current) current.focus({ preventScroll: true });
  }

  function closeModelMenu(options) {
    if (els.modelMenu.hidden) return;
    els.modelMenu.hidden = true;
    els.modelButton.setAttribute('aria-expanded', 'false');
    if (options && options.returnFocus) els.modelButton.focus({ preventScroll: true });
  }

  function selectModel(modelId) {
    if (!MODELS[modelId]) return;
    const chat = activeChat();
    if (chat) { chat.model = modelId; chat.updatedAt = Date.now(); }
    state.model = modelId;
    closeModelMenu({ returnFocus: true });
    renderTopbar();
    persist();
    showToast('Model set to ' + MODELS[modelId].name);
  }

  /* --------------------------------------------------------------- conversation */

  function thinkingHTML() {
    return (
      '<span class="thinking" role="status">' +
        '<span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span>' +
        '<span class="thinking-label">Thinking</span>' +
      '</span>'
    );
  }

  function appendTypingCursor(body) {
    const cursor = document.createElement('span');
    cursor.className = 'typing-cursor';
    cursor.setAttribute('aria-hidden', 'true');

    const last = body.lastElementChild;
    if (last) {
      if (/^(P|H[1-4])$/.test(last.tagName)) { last.appendChild(cursor); return; }
      if (last.tagName === 'UL' || last.tagName === 'OL') {
        const item = last.querySelector('li:last-child');
        if (item) { item.appendChild(cursor); return; }
      }
      if (last.tagName === 'BLOCKQUOTE') {
        const paragraph = last.querySelector('p:last-child');
        if (paragraph) { paragraph.appendChild(cursor); return; }
      }
    }
    body.appendChild(cursor);
  }

  function formatBytes(value) {
    const size = Number(value);
    if (!Number.isFinite(size) || size < 0) return '';
    if (size < 1024) return Math.round(size) + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10240 ? 1 : 0) + ' KB';
    return (size / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function messageFilesHTML(message) {
    const files = Array.isArray(message.attachments) ? message.attachments : [];
    if (!files.length) return '';
    return '<div class="msg-files">' + files.map((file) =>
      '<span class="msg-file" title="' + escapeHTML(file.name) + '">' + icon('file') +
        '<span class="msg-file-name">' + escapeHTML(file.name) + '</span>' +
        '<span class="msg-file-size">' + escapeHTML(formatBytes(file.size)) + (file.truncated ? ' · cut' : '') + '</span>' +
      '</span>'
    ).join('') + '</div>';
  }

  function roleHeaderHTML(isUser, message, model) {
    if (isUser) return '<span class="msg-role">User</span>';
    return (
      '<span class="msg-role">Assistant</span>' +
      '<span class="sys-tag">' + escapeHTML(model.tag) + '</span>' +
      (message.failed ? '<span class="sys-tag is-muted">ERROR</span>' : '') +
      (message.stopped ? '<span class="sys-tag is-muted">STOPPED</span>' : '')
    );
  }

  function feedbackHTML(message) {
    const up = message.feedback === 'up';
    const down = message.feedback === 'down';
    return (
      '<span class="msg-feedback">' +
        '<button class="feedback-btn is-up" type="button" data-action="feedback-up" aria-label="Like this answer" title="Like" aria-pressed="' + up + '">' + icon('thumb-up') + '</button>' +
        '<button class="feedback-btn is-down" type="button" data-action="feedback-down" aria-label="Dislike this answer" title="Dislike" aria-pressed="' + down + '">' + icon('thumb-down') + '</button>' +
      '</span>'
    );
  }

  function userAvatarHTML() {
    if (account) {
      return '<span class="msg-avatar user-avatar has-pfp" aria-hidden="true">' + pfpInner(account) + '</span>';
    }
    return '<span class="msg-avatar user-avatar" aria-hidden="true">' + icon('person') + '</span>';
  }

  function messageHTML(message, chat) {
    const isUser = message.role === 'user';
    const model = MODELS[isUser ? null : (message.model || chat.model)] || MODELS[DEFAULT_MODEL];
    const isStreaming = Boolean(message.streaming);
    const files = isUser ? messageFilesHTML(message) : '';
    let body;
    if (isStreaming) {
      body = message.content
        ? renderMarkdown(message.content) + '<span class="typing-cursor" aria-hidden="true"></span>'
        : thinkingHTML();
    } else if (isUser && files && !message.content.trim()) {
      body = '';
    } else {
      body = renderMarkdown(message.content || '*No response was saved.*');
    }

    const avatar = isUser
      ? userAvatarHTML()
      : '<span class="msg-avatar assistant-avatar mark-shell" aria-hidden="true">' + markShellInner() + '</span>';

    const actions = isStreaming
      ? ''
      : '<div class="msg-actions"><button class="msg-action-btn" type="button" data-action="copy-message" aria-label="Copy message">' +
          icon('copy') + '<span>Copy</span></button></div>';

    const header = roleHeaderHTML(isUser, message, model) + (!isUser && !isStreaming ? feedbackHTML(message) : '');

    return (
      '<article class="band ' + (isUser ? 'band-user' : 'band-assistant') + (isStreaming ? ' is-streaming' : '') + '" ' +
        'data-message-id="' + escapeHTML(message.id) + '" aria-busy="' + (isStreaming ? 'true' : 'false') + '">' +
        '<div class="band-inner">' +
          avatar +
          '<div class="msg-main">' +
            '<header class="msg-header">' + header + '</header>' +
            files +
            '<div class="message-body markdown"' + (isStreaming ? ' aria-live="off"' : '') + '>' + body + '</div>' +
            actions +
          '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function emptyStateHTML() {
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const name = firstNameFor(account);
    const greetingLine = name ? greeting + ', ' + escapeHTML(name) + '.' : greeting + '!';
    const cards = STARTERS.map((starter) =>
      '<button class="starter-card" type="button" data-starter="' + starter.id + '">' +
        '<span class="starter-title">' + escapeHTML(starter.title) + '</span>' +
        '<span class="starter-desc">' + escapeHTML(starter.desc) + '</span>' +
      '</button>'
    ).join('');

    return (
      '<section class="empty-state" aria-labelledby="empty-title">' +
        '<div class="empty-emblem">' +
          '<span class="emblem-mark mark-shell" aria-hidden="true">' + markShellInner() + '</span>' +
        '</div>' +
        '<h1 class="empty-title" id="empty-title">AEGIS-9</h1>' +
        '<p class="empty-sub"><strong>' + greetingLine + '</strong> How can I help you today?</p>' +
        '<div class="examples">' +
          '<h2 class="examples-title">Examples</h2>' +
          '<div class="starter-grid">' + cards + '</div>' +
        '</div>' +
      '</section>'
    );
  }

  function renderConversation() {
    const chat = activeChat();
    if (!chat) {
      els.conversation.innerHTML = emptyStateHTML();
      els.conversation.scrollTop = 0;
      return;
    }
    const bands = chat.messages.map((message) => messageHTML(message, chat)).join('');
    els.conversation.innerHTML = '<div class="chat-stream" role="log" aria-label="Conversation with AEGIS-9">' + bands + '</div>';
  }

  function renderComposerState() {
    const streaming = Boolean(stream);
    const hasText = els.promptInput.value.trim().length > 0 || pendingFiles.length > 0;
    const chat = activeChat();
    const canRegenerate = !streaming && Boolean(chat) && chat.messages.some((message) => message.role === 'assistant');
    els.sendBtn.disabled = streaming || !hasText;
    if (els.attachBtn) els.attachBtn.disabled = streaming;
    els.sendBtn.setAttribute('aria-label', 'Send message');
    els.sendBtn.title = 'Send message';
    if (els.stopBtn) els.stopBtn.hidden = !streaming;
    if (els.regenerateBtn) els.regenerateBtn.hidden = !canRegenerate;
    if (els.stopRow) els.stopRow.hidden = !streaming && !canRegenerate;
  }

  function renderAll() {
    closeModelMenu();
    renderTopbar();
    renderChatList();
    renderConversation();
    renderComposerState();
  }

  function scrollToBottom() {
    els.conversation.scrollTop = els.conversation.scrollHeight;
  }

  function isNearBottom() {
    return els.conversation.scrollHeight - els.conversation.scrollTop - els.conversation.clientHeight < 96;
  }

  function resizeComposer() {
    const input = els.promptInput;
    input.style.height = 'auto';
    const height = Math.min(Math.max(input.scrollHeight, 24), 200);
    input.style.height = height + 'px';
    input.style.overflowY = input.scrollHeight > 200 ? 'auto' : 'hidden';
  }

  function resetComposerHeight() {
    els.promptInput.style.height = '';
    els.promptInput.style.overflowY = '';
  }

  /* ------------------------------------------------------------ file attachments */

  function isProbablyText(text) {
    if (typeof text !== 'string') return false;
    const sample = text.slice(0, 4096);
    if (sample.indexOf('\u0000') !== -1) return false;
    let bad = 0;
    for (let i = 0; i < sample.length; i += 1) {
      if (sample.charCodeAt(i) === 0xFFFD) bad += 1;
    }
    return sample.length === 0 || bad / sample.length < 0.02;
  }

  function pendingFilesHTML() {
    return pendingFiles.map((file) =>
      '<span class="attach-chip" data-file-id="' + escapeHTML(file.id) + '">' + icon('file') +
        '<span class="attach-chip-name" title="' + escapeHTML(file.name) + '">' + escapeHTML(file.name) + '</span>' +
        '<span class="attach-chip-size">' + escapeHTML(formatBytes(file.size)) + (file.truncated ? ' · cut' : '') + '</span>' +
        '<button class="attach-chip-remove" type="button" data-action="remove-file" aria-label="Remove ' + escapeHTML(file.name) + '" title="Remove">' + icon('x') + '</button>' +
      '</span>'
    ).join('');
  }

  function renderPendingFiles() {
    if (!els.attachList) return;
    els.attachList.innerHTML = pendingFilesHTML();
    els.attachList.hidden = pendingFiles.length === 0;
  }

  function removePendingFile(id) {
    pendingFiles = pendingFiles.filter((file) => file.id !== id);
    renderPendingFiles();
    renderComposerState();
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (stream) {
      showToast('Wait for the answer to finish before adding files');
      return;
    }
    let added = 0;
    let tooBig = 0;
    let binary = 0;
    let full = 0;
    let cut = 0;
    for (const file of files) {
      if (pendingFiles.length >= MAX_ATTACH_FILES) { full += 1; continue; }
      if (file.size > MAX_ATTACH_BYTES) { tooBig += 1; continue; }
      let raw;
      try {
        raw = await file.text();
      } catch (error) {
        binary += 1;
        continue;
      }
      if (!isProbablyText(raw)) { binary += 1; continue; }
      const used = pendingFiles.reduce((sum, item) => sum + item.content.length, 0);
      const room = MAX_ATTACH_TOTAL_CHARS - used;
      if (room <= 0) { full += 1; continue; }
      let content = raw;
      let truncated = false;
      if (content.length > MAX_ATTACH_CHARS) {
        content = content.slice(0, MAX_ATTACH_CHARS);
        truncated = true;
      }
      if (content.length > room) {
        content = content.slice(0, room);
        truncated = true;
      }
      pendingFiles.push({
        id: uid(),
        name: (file.name || 'file').slice(0, 80),
        size: Number.isFinite(file.size) ? file.size : content.length,
        content,
        truncated,
      });
      added += 1;
      if (truncated) cut += 1;
    }
    renderPendingFiles();
    renderComposerState();
    const notes = [];
    if (tooBig) notes.push(tooBig + ' over 2 MB');
    if (binary) notes.push(binary + ' not text (this model reads text only)');
    if (full) notes.push('over the limit of ' + MAX_ATTACH_FILES + ' files or ' + Math.round(MAX_ATTACH_TOTAL_CHARS / 1000) + 'K characters');
    if (cut) notes.push('long text was cut short');
    if (notes.length) {
      showToast((added ? 'Added ' + added + (added === 1 ? ' file. ' : ' files. ') : '') + 'Skipped: ' + notes.join(', '));
    } else if (added) {
      showToast(added === 1 ? 'File added' : added + ' files added');
    }
  }

  /* --------------------------------------------------------------- live answers */

  function messageContentForAPI(message) {
    const text = typeof message.content === 'string' ? message.content : '';
    const files = Array.isArray(message.attachments) ? message.attachments : [];
    if (!files.length) return text;
    const blocks = files.map((file) => {
      const note = file.truncated ? '\n[The rest of this file was cut off.]' : '';
      return '--- Attached file: ' + file.name + ' ---\n' + file.content + note + '\n--- End of attached file: ' + file.name + ' ---';
    });
    return (text ? text + '\n\n' : '') + blocks.join('\n\n');
  }

  function chatHistoryForAPI(chat) {
    return chat.messages
      .filter((message) => {
        if (message.streaming || message.failed) return false;
        if (message.role === 'assistant' && message.content === STOPPED_EMPTY_TEXT) return false;
        if (!messageContentForAPI(message).trim()) return false;
        return message.role === 'user' || message.role === 'assistant';
      })
      .map((message) => ({ role: message.role, content: messageContentForAPI(message) }))
      .slice(-20);
  }

  async function requestLiveReply(messages, mode, signal) {
    let response;
    try {
      response = await fetch(CHAT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ mode, messages }),
        signal,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      const wrapped = new Error('Could not reach the chat service. Check your connection and try again.');
      wrapped.code = 'NETWORK';
      throw wrapped;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        const missing = new Error('Live chat endpoint is not available.');
        missing.code = 'ENDPOINT_MISSING';
        throw missing;
      }
      const failed = new Error('The chat service returned an unexpected response (HTTP ' + response.status + ').');
      failed.code = 'BAD_RESPONSE';
      throw failed;
    }

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      const failed = new Error('The chat service returned invalid JSON.');
      failed.code = 'BAD_RESPONSE';
      throw failed;
    }

    if (!response.ok) {
      const parts = [];
      if (data && typeof data.error === 'string' && data.error.trim()) parts.push(data.error.trim());
      if (data && typeof data.detail === 'string' && data.detail.trim()) parts.push(data.detail.trim());
      const failed = new Error(parts.join(' ') || 'The chat service returned HTTP ' + response.status + '.');
      failed.code = 'API_ERROR';
      failed.status = response.status;
      throw failed;
    }

    const reply = data && typeof data.reply === 'string' ? data.reply.trim() : '';
    if (!reply) {
      const failed = new Error('The model returned an empty answer. Try again.');
      failed.code = 'EMPTY';
      throw failed;
    }
    return reply;
  }

  function streamIsCurrent(target, messageId) {
    return stream === target && target.messageId === messageId;
  }

  function failStream(target, messageId, errorText) {
    if (!streamIsCurrent(target, messageId)) return;
    if (stream.timer) window.clearTimeout(stream.timer);
    if (stream.controller) {
      try { stream.controller.abort(); } catch (error) { /* ignore */ }
    }
    stream = null;

    const chat = state.chats.find((item) => item.id === target.chatId);
    const message = chat ? chat.messages.find((item) => item.id === messageId) : null;
    if (message) {
      delete message.streaming;
      message.failed = true;
      message.content = '**Live answer failed.** ' + (errorText || 'Try again.');
      if (chat) chat.updatedAt = Date.now();
    }

    persist();

    if (state.activeChatId === target.chatId && message) {
      const article = els.conversation.querySelector('[data-message-id="' + cssEscape(messageId) + '"]');
      if (article) finalizeArticle(article, message);
      if (autoFollow) scrollToBottom();
    }

    renderChatList();
    renderComposerState();
    showToast('Live answer failed');
  }

  /* ------------------------------------------------------------------- streaming */

  function scheduleChunk(delay) {
    if (!stream) return;
    stream.timer = window.setTimeout(streamNextChunk, delay);
  }

  function updateStreamingDOM(message) {
    const article = els.conversation.querySelector('[data-message-id="' + cssEscape(message.id) + '"]');
    if (!article) return;
    const body = article.querySelector('.message-body');
    if (!body) return;
    if (!message.content) { body.innerHTML = thinkingHTML(); return; }
    body.innerHTML = renderMarkdown(message.content);
    appendTypingCursor(body);
  }

  function streamNextChunk() {
    if (!stream) return;
    const chat = state.chats.find((item) => item.id === stream.chatId);
    const message = chat ? chat.messages.find((item) => item.id === stream.messageId) : null;
    if (!chat || !message) {
      if (stream.timer) window.clearTimeout(stream.timer);
      stream = null;
      renderComposerState();
      return;
    }

    const full = stream.full;
    if (stream.index >= full.length) { finishStream(false); return; }

    const reduced = REDUCED_MOTION.matches;
    let size = reduced
      ? Math.max(18, Math.ceil(full.length / 42))
      : Math.max(2, Math.ceil(full.length / 180));
    let end = Math.min(full.length, stream.index + size);
    const lastCode = full.charCodeAt(end - 1);
    if (lastCode >= 0xD800 && lastCode <= 0xDBFF && end < full.length) end += 1;

    stream.index = end;
    message.content = full.slice(0, end);

    if (state.activeChatId === stream.chatId) {
      updateStreamingDOM(message);
      if (autoFollow) scrollToBottom();
    }

    const now = Date.now();
    if (now - lastStreamPersist > 900) {
      lastStreamPersist = now;
      persist();
    }

    let delay;
    if (reduced) {
      delay = 10;
    } else {
      delay = 10 + Math.random() * 8;
      const lastChar = full.charAt(end - 1);
      if (/[.!?]/.test(lastChar)) delay += 24 + Math.random() * 24;
      else if (lastChar === '\n') delay += 12;
    }
    scheduleChunk(delay);
  }

  function finalizeArticle(article, message) {
    const model = MODELS[message.model] || MODELS[DEFAULT_MODEL];
    article.classList.remove('is-streaming');
    article.setAttribute('aria-busy', 'false');

    const header = article.querySelector('.msg-header');
    if (header) header.innerHTML = roleHeaderHTML(false, message, model) + feedbackHTML(message);

    const body = article.querySelector('.message-body');
    if (body) {
      body.innerHTML = renderMarkdown(message.content);
      body.removeAttribute('aria-live');
    }

    const main = article.querySelector('.msg-main');
    if (main && !main.querySelector('.msg-actions')) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.innerHTML = '<button class="msg-action-btn" type="button" data-action="copy-message" aria-label="Copy message">' +
        icon('copy') + '<span>Copy</span></button>';
      main.appendChild(actions);
    }
  }

  function finishStream(stopped) {
    if (!stream) return false;
    const { chatId, messageId, controller } = stream;
    if (stream.timer) window.clearTimeout(stream.timer);
    if (controller) {
      try { controller.abort(); } catch (error) { /* ignore */ }
    }
    stream = null;

    const chat = state.chats.find((item) => item.id === chatId);
    const message = chat ? chat.messages.find((item) => item.id === messageId) : null;
    if (message) {
      delete message.streaming;
      if (chat) chat.updatedAt = Date.now();
      if (stopped) {
        message.stopped = true;
        if (!message.content.trim()) message.content = STOPPED_EMPTY_TEXT;
      } else if (!message.content.trim()) {
        message.content = '*No response was generated.*';
      }
    }

    persist();

    if (state.activeChatId === chatId && message) {
      const article = els.conversation.querySelector('[data-message-id="' + cssEscape(messageId) + '"]');
      if (article) finalizeArticle(article, message);
      if (autoFollow) scrollToBottom();
    }

    renderChatList();
    renderComposerState();
    return Boolean(message);
  }

  function stopGeneration(options) {
    if (!stream) return;
    const stopped = finishStream(true);
    if (stopped && (!options || options.toast !== false)) showToast('Response stopped');
  }

  /* ----------------------------------------------------------- sending + routing */

  function beginReply(chat, history) {
    const now = Date.now();
    const assistantMessage = {
      id: uid(),
      role: 'assistant',
      content: '',
      createdAt: now,
      model: chat.model,
      streaming: true,
    };
    chat.messages.push(assistantMessage);
    chat.updatedAt = now;

    const lastUser = history.length ? history[history.length - 1].content : '';
    const controller = new AbortController();
    const currentStream = {
      chatId: chat.id,
      messageId: assistantMessage.id,
      full: '',
      index: 0,
      timer: null,
      controller,
    };
    stream = currentStream;
    lastStreamPersist = Date.now();
    autoFollow = true;

    closeModelMenu();
    persist();
    renderTopbar();
    renderChatList();
    renderConversation();
    scrollToBottom();
    renderComposerState();

    requestLiveReply(history, chat.model, controller.signal)
      .then((reply) => {
        if (!streamIsCurrent(currentStream, assistantMessage.id)) return;
        currentStream.controller = null;
        currentStream.full = reply;
        currentStream.index = 0;
        scheduleChunk(30);
      })
      .catch((error) => {
        if (!streamIsCurrent(currentStream, assistantMessage.id)) return;
        if (error && error.name === 'AbortError') return;
        currentStream.controller = null;
        if (error && error.code === 'ENDPOINT_MISSING') {
          currentStream.full = LOCAL_REPLY_NOTE + buildResponse(lastUser, chat.model);
          currentStream.index = 0;
          scheduleChunk(120);
          return;
        }
        failStream(currentStream, assistantMessage.id, error && error.message);
      });
  }

  function regenerateResponse() {
    if (stream) return;
    const chat = activeChat();
    if (!chat) return;
    let lastUserIndex = -1;
    for (let i = chat.messages.length - 1; i >= 0; i -= 1) {
      if (chat.messages[i].role === 'user') { lastUserIndex = i; break; }
    }
    if (lastUserIndex < 0) {
      showToast('Nothing to regenerate yet');
      return;
    }
    chat.messages = chat.messages.slice(0, lastUserIndex + 1);
    const history = chatHistoryForAPI(chat);
    if (!history.length) return;
    autoFollow = true;
    beginReply(chat, history);
    showToast('Regenerating response');
  }

  function sendMessage(explicitText) {
    if (stream) return;
    const input = els.promptInput;
    const fromInput = typeof explicitText !== 'string';
    const typed = (fromInput ? input.value : explicitText).trim();
    const files = pendingFiles.slice();
    if (!typed && !files.length) return;
    const text = typed || (files.length === 1 ? 'Read the attached file.' : 'Read the attached files.');

    let chat = activeChat();
    if (!chat) {
      const now = Date.now();
      chat = {
        id: uid(),
        title: deriveTitle(typed || (files.length === 1 ? files[0].name : text)),
        createdAt: now,
        updatedAt: now,
        model: state.model,
        messages: [],
      };
      state.chats.push(chat);
      state.activeChatId = chat.id;
    }

    const now = Date.now();
    chat.updatedAt = now;
    const userMessage = { id: uid(), role: 'user', content: text, createdAt: now };
    if (files.length) {
      userMessage.attachments = files.map((file) => ({
        name: file.name,
        size: file.size,
        content: file.content,
        truncated: file.truncated,
      }));
    }
    chat.messages.push(userMessage);
    if (files.length) {
      pendingFiles = [];
      renderPendingFiles();
    }

    if (fromInput) {
      input.value = '';
      resetComposerHeight();
    }

    beginReply(chat, chatHistoryForAPI(chat));

    if (!fromInput) {
      if (document.activeElement === input) input.focus({ preventScroll: true });
    } else {
      input.focus({ preventScroll: true });
    }
  }

  function newChat() {
    closeModelMenu();
    if (stream) {
      finishStream(true);
      showToast('Response stopped');
    }
    state.activeChatId = null;
    autoFollow = true;
    persist();
    renderAll();
    closeMobileSidebar();
    els.conversation.scrollTop = 0;
    if (!isMobile()) window.requestAnimationFrame(() => els.promptInput.focus({ preventScroll: true }));
  }

  function openChat(chatId) {
    const chat = state.chats.find((item) => item.id === chatId);
    if (!chat) return;
    closeModelMenu();
    if (chatId === state.activeChatId) {
      closeMobileSidebar();
      return;
    }
    if (stream) {
      finishStream(true);
      showToast('Response stopped');
    }
    state.activeChatId = chatId;
    state.model = chat.model;
    autoFollow = true;
    persist();
    renderAll();
    scrollToBottom();
    closeMobileSidebar();
  }

  function clearAllChats() {
    if (stream) {
      if (stream.timer) window.clearTimeout(stream.timer);
      if (stream.controller) {
        try { stream.controller.abort(); } catch (error) { /* ignore */ }
      }
      stream = null;
    }
    markDeleted(state.chats.map((chat) => chat.id));
    state.chats = [];
    state.activeChatId = null;
    state.search = '';
    autoFollow = true;
    els.chatSearch.value = '';
    els.searchClear.hidden = true;
    persist();
    renderAll();
    els.conversation.scrollTop = 0;
    showToast('Chat history cleared');
  }

  function requestClearHistory() {
    if (!state.chats.length) return;
    const count = state.chats.length;
    openConfirm({
      title: 'Clear all chats?',
      message: 'This deletes ' + count + (count === 1 ? ' chat' : ' chats') + ' and every message saved in this browser. This cannot be undone.',
      confirmLabel: 'Clear history',
      onConfirm: clearAllChats,
    });
  }

  function requestDeleteChat(chatId) {
    const chat = state.chats.find((item) => item.id === chatId);
    if (!chat) return;
    openConfirm({
      title: 'Delete chat?',
      message: '“' + chat.title + '” will be removed from this browser. This cannot be undone.',
      confirmLabel: 'Delete chat',
      onConfirm: () => deleteChat(chatId),
    });
  }

  function deleteChat(chatId) {
    const wasActive = state.activeChatId === chatId;
    if (stream && stream.chatId === chatId) {
      if (stream.timer) window.clearTimeout(stream.timer);
      if (stream.controller) {
        try { stream.controller.abort(); } catch (error) { /* ignore */ }
      }
      stream = null;
    }
    markDeleted([chatId]);
    state.chats = state.chats.filter((item) => item.id !== chatId);

    if (wasActive) {
      const next = sortedChats()[0] || null;
      state.activeChatId = next ? next.id : null;
      if (next) state.model = next.model;
      autoFollow = true;
      persist();
      renderAll();
      if (next) scrollToBottom();
      else els.conversation.scrollTop = 0;
    } else {
      persist();
      renderChatList();
      renderComposerState();
    }
    showToast('Chat deleted');
  }

  /* -------------------------------------------------------------------- dialogs */

  function openConfirm(config) {
    pendingConfirm = config.onConfirm || null;
    els.confirmTitle.textContent = config.title || 'Are you sure?';
    els.confirmText.textContent = config.message || '';
    els.confirmOk.textContent = config.confirmLabel || 'Confirm';
    els.confirmDialog.showModal();
  }

  function openRenameDialog(chatId) {
    const chat = state.chats.find((item) => item.id === chatId);
    if (!chat) return;
    renameChatId = chatId;
    els.renameInput.value = chat.title;
    els.renameDialog.showModal();
    window.requestAnimationFrame(() => {
      els.renameInput.focus();
      els.renameInput.select();
    });
  }

  function openSettings() {
    renderTopbar();
    if (els.settingsAccount) els.settingsAccount.textContent = account ? account.email : 'Guest';
    els.settingsDialog.showModal();
  }

  /* -------------------------------------------------------------- copy helpers */

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) { /* fall through to legacy path */ }
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  function markCopied(button, copiedLabel, baseLabel) {
    const token = String(Date.now()) + Math.random();
    button.dataset.copyToken = token;
    button.classList.add('is-copied');
    button.innerHTML = icon('check') + '<span>' + escapeHTML(copiedLabel) + '</span>';
    window.setTimeout(() => {
      if (!button.isConnected || button.dataset.copyToken !== token) return;
      button.classList.remove('is-copied');
      button.innerHTML = icon('copy') + '<span>' + escapeHTML(baseLabel) + '</span>';
      delete button.dataset.copyToken;
    }, 1700);
  }

  async function copyCodeFromButton(button) {
    const block = button.closest('.code-block');
    const codeEl = block ? block.querySelector('pre code') : null;
    if (!codeEl) return;
    const ok = await copyText(codeEl.textContent || '');
    if (ok) {
      markCopied(button, 'Copied', 'Copy code');
      showToast('Code copied to clipboard');
    } else {
      showToast('Copy failed. Select the code and copy it.');
    }
  }

  async function copyMessageFromButton(button) {
    const article = button.closest('[data-message-id]');
    const chat = activeChat();
    if (!article || !chat) return;
    const message = chat.messages.find((item) => item.id === article.dataset.messageId);
    if (!message) return;
    const ok = await copyText(message.content || '');
    if (ok) {
      markCopied(button, 'Copied', 'Copy');
      showToast('Message copied to clipboard');
    } else {
      showToast('Copy failed. Select the text and copy it.');
    }
  }

  /* -------------------------------------------------------------------- events */

  function onChatListClick(event) {
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;
    const item = actionButton.closest('[data-chat-id]');
    if (!item) return;
    const chatId = item.dataset.chatId;
    const action = actionButton.dataset.action;
    if (action === 'open-chat') openChat(chatId);
    else if (action === 'rename-chat') openRenameDialog(chatId);
    else if (action === 'delete-chat') requestDeleteChat(chatId);
  }

  function onConversationClick(event) {
    const starter = event.target.closest('[data-starter]');
    if (starter) {
      const match = STARTERS.find((item) => item.id === starter.dataset.starter);
      if (match) sendMessage(match.prompt);
      return;
    }
    const copyMessage = event.target.closest('[data-action="copy-message"]');
    if (copyMessage) { copyMessageFromButton(copyMessage); return; }
    const feedback = event.target.closest('[data-action="feedback-up"], [data-action="feedback-down"]');
    if (feedback) {
      const article = feedback.closest('[data-message-id]');
      if (article) setFeedback(article.dataset.messageId, feedback.dataset.action === 'feedback-up' ? 'up' : 'down');
      return;
    }
    const copyCode = event.target.closest('[data-action="copy-code"]');
    if (copyCode) copyCodeFromButton(copyCode);
  }

  function updateFeedbackUI(article, message) {
    const up = article.querySelector('[data-action="feedback-up"]');
    const down = article.querySelector('[data-action="feedback-down"]');
    if (up) up.setAttribute('aria-pressed', String(message.feedback === 'up'));
    if (down) down.setAttribute('aria-pressed', String(message.feedback === 'down'));
  }

  function setFeedback(messageId, value) {
    const chat = activeChat();
    if (!chat) return;
    const message = chat.messages.find((item) => item.id === messageId);
    if (!message || message.role !== 'assistant') return;
    const next = message.feedback === value ? null : value;
    if (next) message.feedback = next;
    else delete message.feedback;
    chat.updatedAt = Date.now();
    persist();
    const article = els.conversation.querySelector('[data-message-id="' + cssEscape(messageId) + '"]');
    if (article) updateFeedbackUI(article, message);
    showToast(next ? 'Thanks for the feedback' : 'Feedback removed');
  }

  function bindEvents() {
    els.newChatBtn.addEventListener('click', newChat);
    if (els.mobileNewChatBtn) els.mobileNewChatBtn.addEventListener('click', newChat);
    if (els.stopBtn) els.stopBtn.addEventListener('click', () => stopGeneration());
    if (els.regenerateBtn) els.regenerateBtn.addEventListener('click', regenerateResponse);
    if (els.accountBtn) els.accountBtn.addEventListener('click', openAccountDialog);
    if (els.sidebarAccount) {
      els.sidebarAccount.addEventListener('click', (event) => {
        const actionBtn = event.target.closest('[data-account-action]');
        if (!actionBtn) return;
        if (actionBtn.dataset.accountAction === 'signout') signOut();
        else openAccountDialog();
      });
    }
    if (els.authClose) els.authClose.addEventListener('click', () => els.authDialog.close());
    if (els.authBody) {
      els.authBody.addEventListener('click', (event) => {
        if (event.target.closest('#google-signin-btn') || event.target.closest('#google-reconnect-btn') || event.target.closest('#google-use-btn')) { startGoogleSignIn(); return; }
        if (event.target.closest('#sync-now-btn')) { syncHistory(); return; }
        if (event.target.closest('#signout-btn')) { signOut(); return; }
        if (event.target.closest('#auth-done-btn')) els.authDialog.close();
      });
    }
    if (els.authDialog) {
      els.authDialog.addEventListener('submit', (event) => {
        if (event.target && event.target.id === 'email-auth-form') handleEmailAuthSubmit(event);
      });
    }
    els.sidebarToggle.addEventListener('click', toggleSidebar);
    els.sidebarClose.addEventListener('click', () => {
      closeMobileSidebar();
      els.sidebarToggle.focus({ preventScroll: true });
    });
    els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
    els.chatList.addEventListener('click', onChatListClick);

    els.chatSearch.addEventListener('input', () => setSearch(els.chatSearch.value));
    els.chatSearch.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && els.chatSearch.value) {
        event.preventDefault();
        event.stopPropagation();
        setSearch('', { focus: true });
      }
    });
    els.searchClear.addEventListener('click', () => setSearch('', { focus: true }));
    els.clearHistoryBtn.addEventListener('click', requestClearHistory);
    els.settingsBtn.addEventListener('click', openSettings);

    els.promptInput.addEventListener('input', () => {
      resizeComposer();
      renderComposerState();
    });
    if (els.attachBtn && els.fileInput) {
      els.attachBtn.addEventListener('click', () => {
        if (stream) return;
        els.fileInput.click();
      });
      els.fileInput.addEventListener('change', () => {
        const chosen = Array.from(els.fileInput.files || []);
        els.fileInput.value = '';
        addFiles(chosen);
      });
    }
    if (els.attachList) {
      els.attachList.addEventListener('click', (event) => {
        const button = event.target.closest('[data-action="remove-file"]');
        if (!button) return;
        const chip = button.closest('[data-file-id]');
        if (chip) removePendingFile(chip.dataset.fileId);
      });
    }
    if (els.composerWrap) {
      const hasFiles = (event) => Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).indexOf('Files') !== -1);
      els.composerWrap.addEventListener('dragenter', (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        els.composerWrap.classList.add('is-dragover');
      });
      els.composerWrap.addEventListener('dragover', (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        els.composerWrap.classList.add('is-dragover');
      });
      els.composerWrap.addEventListener('dragleave', (event) => {
        if (event.relatedTarget && els.composerWrap.contains(event.relatedTarget)) return;
        els.composerWrap.classList.remove('is-dragover');
      });
      els.composerWrap.addEventListener('drop', (event) => {
        if (!event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) return;
        event.preventDefault();
        els.composerWrap.classList.remove('is-dragover');
        addFiles(event.dataTransfer.files);
      });
    }
    els.promptInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (stream) return;
        sendMessage();
      }
    });
    els.composerForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (stream) {
        stopGeneration();
        return;
      }
      sendMessage();
    });

    els.conversation.addEventListener('click', onConversationClick);
    els.conversation.addEventListener('scroll', () => {
      if (stream) autoFollow = isNearBottom();
    }, { passive: true });

    els.modelButton.addEventListener('click', () => {
      if (els.modelMenu.hidden) openModelMenu();
      else closeModelMenu();
    });
    els.modelButton.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openModelMenu();
      } else if (event.key === 'Escape') {
        closeModelMenu();
      }
    });
    els.modelMenu.addEventListener('click', (event) => {
      const option = event.target.closest('.model-option');
      if (option && option.dataset.model) selectModel(option.dataset.model);
    });
    els.modelMenu.addEventListener('keydown', (event) => {
      const options = [...els.modelMenu.querySelectorAll('.model-option')];
      if (!options.length) return;
      const index = options.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        options[(index + 1 + options.length) % options.length].focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        options[(index - 1 + options.length) % options.length].focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        options[0].focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        options[options.length - 1].focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeModelMenu({ returnFocus: true });
      } else if (event.key === 'Tab') {
        closeModelMenu();
      }
    });

    document.addEventListener('pointerdown', (event) => {
      if (!els.modelMenu.hidden && !els.modelSelect.contains(event.target)) closeModelMenu();
    }, true);

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog[open]')) return;
      if (!els.modelMenu.hidden) {
        event.preventDefault();
        closeModelMenu({ returnFocus: true });
        return;
      }
      if (isMobile() && els.app.classList.contains('sidebar-open')) {
        event.preventDefault();
        closeMobileSidebar();
        els.sidebarToggle.focus({ preventScroll: true });
      }
    });

    if (typeof mobileMedia.addEventListener === 'function') {
      mobileMedia.addEventListener('change', applySidebarState);
    } else if (typeof mobileMedia.addListener === 'function') {
      mobileMedia.addListener(applySidebarState);
    }

    /* rename */
    els.renameForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = els.renameInput.value.trim().replace(/\s+/g, ' ');
      if (!title) {
        els.renameInput.focus();
        return;
      }
      const chat = state.chats.find((item) => item.id === renameChatId);
      els.renameDialog.close();
      if (!chat) return;
      chat.title = title.slice(0, 80);
      chat.updatedAt = Date.now();
      persist();
      renderChatList();
      showToast('Chat renamed');
    });
    els.renameCancel.addEventListener('click', () => els.renameDialog.close());
    els.renameDialog.addEventListener('close', () => { renameChatId = null; });

    /* confirm */
    els.confirmForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const action = pendingConfirm;
      pendingConfirm = null;
      els.confirmDialog.close();
      if (typeof action === 'function') action();
    });
    els.confirmCancel.addEventListener('click', () => {
      pendingConfirm = null;
      els.confirmDialog.close();
    });
    els.confirmDialog.addEventListener('close', () => { pendingConfirm = null; });

    /* settings */
    els.settingsClose.addEventListener('click', () => els.settingsDialog.close());
    els.settingsDone.addEventListener('click', () => els.settingsDialog.close());
    els.settingsClear.addEventListener('click', () => {
      els.settingsDialog.close();
      requestClearHistory();
    });

    /* click outside a modal card closes it */
    [els.renameDialog, els.confirmDialog, els.settingsDialog, els.authDialog].filter(Boolean).forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });
  }

  /* ---------------------------------------------------------------------- init */

  function init() {
    renderModelMenu();
    applySidebarState();
    bindEvents();
    renderAccountUI();
    renderAll();
    els.chatSearch.value = '';
    els.searchClear.hidden = true;
    resizeComposer();
    renderComposerState();
    if (activeChat()) scrollToBottom();
    loadConfig();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') pullSync();
    });
    window.addEventListener('focus', pullSync);
    window.setInterval(pullSync, AUTO_PULL_MS);
    if (account && account.provider === 'google') syncHistory();
  }

  init();
})();
