/* AEGIS-9 — client-side UI, state, streaming and routing.
   Depends on markdown.js and responses.js. Live answers come from /api/chat
   (the Cloudflare Worker); local responses.js is the fallback. */
(function () {
  'use strict';

  const { escapeHTML, renderMarkdown } = window.AegisMarkdown;
  const { STARTERS, buildResponse } = window.AegisResponses;

  const STORAGE_KEY = 'aegis9.chat.state.v1';
  const CHAT_ENDPOINT = '/api/chat';
  const DEFAULT_MODEL = 'core';
  const STOPPED_EMPTY_TEXT = '*Generation stopped before any output.*';
  const LOCAL_REPLY_NOTE = '> **Local demo reply.** The live Qwen chat is not available here.\n\n';
  const MOBILE_QUERY = '(max-width: 900px)';
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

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
    composerForm: $('composer-form'),
    promptInput: $('prompt-input'),
    sendBtn: $('send-btn'),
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
  };

  const mobileMedia = window.matchMedia(MOBILE_QUERY);
  const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  let state = loadState();
  let stream = null;
  let autoFollow = true;
  let toastTimer = null;
  let pendingConfirm = null;
  let renameChatId = null;
  let lastStreamPersist = 0;
  let storageWarned = false;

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

  function formatTime(timestamp) {
    try { return timeFormatter.format(new Date(timestamp)); } catch (error) { return ''; }
  }

  function isoTime(timestamp) {
    try { return new Date(timestamp).toISOString(); } catch (error) { return ''; }
  }

  function freshState() {
    return { chats: [], activeChatId: null, model: DEFAULT_MODEL, sidebarCollapsed: false, search: '' };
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

  function loadState() {
    const base = freshState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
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
      const active = chats.find((chat) => chat.id === parsed.activeChatId) || null;
      return {
        chats,
        activeChatId: active ? active.id : null,
        model: active ? active.model : storedModel,
        sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
        search: '',
      };
    } catch (error) {
      return base;
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        chats: state.chats,
        activeChatId: state.activeChatId,
        model: state.model,
        sidebarCollapsed: state.sidebarCollapsed,
      }));
    } catch (error) {
      if (!storageWarned) {
        storageWarned = true;
        showToast('Could not save. Browser storage is unavailable or full.');
      }
    }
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

  function groupFor(timestamp) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (timestamp >= startOfToday) return 'Today';
    if (timestamp >= startOfToday - 86400000) return 'Yesterday';
    if (timestamp >= startOfToday - 7 * 86400000) return 'Previous 7 days';
    return 'Older';
  }

  function chatItemHTML(chat) {
    const active = chat.id === state.activeChatId;
    const title = escapeHTML(chat.title || 'Untitled chat');
    return (
      '<div class="chat-item' + (active ? ' active' : '') + '" data-chat-id="' + escapeHTML(chat.id) + '">' +
        '<button class="chat-select" type="button" data-action="open-chat"' + (active ? ' aria-current="true"' : '') + ' title="' + title + '">' +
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
      '<div class="sidebar-empty">' + icon('panel') +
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

    let html = '';
    if (query) {
      html += '<h3 class="group-label">Results</h3>' + chats.map(chatItemHTML).join('');
    } else {
      const groups = new Map();
      for (const chat of chats) {
        const label = groupFor(chat.updatedAt);
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(chat);
      }
      for (const [label, items] of groups) {
        html += '<section class="chat-group" aria-label="' + escapeHTML(label) + '">' +
          '<h3 class="group-label">' + escapeHTML(label) + '</h3>' +
          items.map(chatItemHTML).join('') +
        '</section>';
      }
    }
    els.chatList.innerHTML = html;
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
    ).join('') + '<div class="model-menu-foot">MODEL PROFILE // QWEN VIA CLOUDFLARE</div>';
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
    if (chat) chat.model = modelId;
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
        '<span class="thinking-label">Processing</span>' +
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

  function messageHTML(message, chat) {
    const isUser = message.role === 'user';
    const model = MODELS[isUser ? null : (message.model || chat.model)] || MODELS[DEFAULT_MODEL];
    const isStreaming = Boolean(message.streaming);
    let body;
    if (isStreaming) {
      body = message.content
        ? renderMarkdown(message.content) + '<span class="typing-cursor" aria-hidden="true"></span>'
        : thinkingHTML();
    } else {
      body = renderMarkdown(message.content || '*No response was saved.*');
    }

    const tag = isUser
      ? '<span class="sys-tag is-muted">YOU</span>'
      : '<span class="sys-tag">' + escapeHTML(model.tag) + '</span>' +
        (message.failed ? '<span class="sys-tag is-muted">ERROR</span>' : '') +
        (message.stopped ? '<span class="sys-tag is-muted">STOPPED</span>' : '');

    const avatar = isUser
      ? '<span class="msg-avatar user-avatar" aria-hidden="true">M</span>'
      : '<span class="msg-avatar assistant-avatar mark-shell" aria-hidden="true">' + markShellInner() + '</span>';

    const actions = isStreaming
      ? ''
      : '<div class="msg-actions"><button class="msg-action-btn" type="button" data-action="copy-message" aria-label="Copy message">' +
          icon('copy') + '<span>Copy</span></button></div>';

    const time = escapeHTML(formatTime(message.createdAt));
    return (
      '<article class="band ' + (isUser ? 'band-user' : 'band-assistant') + (isStreaming ? ' is-streaming' : '') + '" ' +
        'data-message-id="' + escapeHTML(message.id) + '" aria-busy="' + (isStreaming ? 'true' : 'false') + '">' +
        '<div class="band-inner">' +
          avatar +
          '<div class="msg-main">' +
            '<header class="msg-header">' +
              '<span class="msg-author">' + (isUser ? 'Marvin' : 'AEGIS-9') + '</span>' +
              tag +
              (time ? '<time class="msg-time" datetime="' + escapeHTML(isoTime(message.createdAt)) + '">' + time + '</time>' : '') +
            '</header>' +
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
    const cards = STARTERS.map((starter) =>
      '<button class="starter-card" type="button" data-starter="' + starter.id + '">' +
        '<span class="starter-icon" aria-hidden="true">' + icon(starter.icon) + '</span>' +
        '<span class="starter-copy">' +
          '<span class="starter-title">' + escapeHTML(starter.title) + '</span>' +
          '<span class="starter-desc">' + escapeHTML(starter.desc) + '</span>' +
        '</span>' +
        icon('arrow-up-right', 'starter-arrow') +
      '</button>'
    ).join('');

    return (
      '<section class="empty-state" aria-labelledby="empty-title">' +
        '<div class="empty-emblem">' +
          '<span class="emblem-mark mark-shell" aria-hidden="true">' + markShellInner() + '</span>' +
        '</div>' +
        '<span class="empty-kicker">Secure channel // ready</span>' +
        '<h1 class="empty-title" id="empty-title">AEGIS-9</h1>' +
        '<p class="empty-sub"><strong>' + greeting + ', Marvin.</strong> Ask anything, or start with one of these.</p>' +
        '<div class="starter-grid">' + cards + '</div>' +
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
    const hasText = els.promptInput.value.trim().length > 0;
    els.sendBtn.classList.toggle('is-stop', streaming);
    els.sendBtn.disabled = streaming ? false : !hasText;
    const label = streaming ? 'Stop generating' : 'Send message';
    els.sendBtn.setAttribute('aria-label', label);
    els.sendBtn.title = label;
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
    const height = Math.min(Math.max(input.scrollHeight, 40), 200);
    input.style.height = height + 'px';
    input.style.overflowY = input.scrollHeight > 200 ? 'auto' : 'hidden';
  }

  function resetComposerHeight() {
    els.promptInput.style.height = '';
    els.promptInput.style.overflowY = '';
  }

  /* --------------------------------------------------------------- live answers */

  function chatHistoryForAPI(chat) {
    return chat.messages
      .filter((message) => {
        if (message.streaming || message.failed) return false;
        if (typeof message.content !== 'string' || !message.content.trim()) return false;
        if (message.role === 'assistant' && message.content === STOPPED_EMPTY_TEXT) return false;
        return message.role === 'user' || message.role === 'assistant';
      })
      .map((message) => ({ role: message.role, content: message.content }))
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
    if (header) {
      header.innerHTML =
        '<span class="msg-author">AEGIS-9</span>' +
        '<span class="sys-tag">' + escapeHTML(model.tag) + '</span>' +
        (message.failed ? '<span class="sys-tag is-muted">ERROR</span>' : '') +
        (message.stopped ? '<span class="sys-tag is-muted">STOPPED</span>' : '') +
        '<time class="msg-time" datetime="' + escapeHTML(isoTime(message.createdAt)) + '">' + escapeHTML(formatTime(message.createdAt)) + '</time>';
    }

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

  function sendMessage(explicitText) {
    if (stream) return;
    const input = els.promptInput;
    const fromInput = typeof explicitText !== 'string';
    const text = (fromInput ? input.value : explicitText).trim();
    if (!text) return;

    let chat = activeChat();
    if (!chat) {
      const now = Date.now();
      chat = {
        id: uid(),
        title: deriveTitle(text),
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
    chat.messages.push({ id: uid(), role: 'user', content: text, createdAt: now });
    const assistantMessage = {
      id: uid(),
      role: 'assistant',
      content: '',
      createdAt: now,
      model: chat.model,
      streaming: true,
    };
    chat.messages.push(assistantMessage);

    if (fromInput) {
      input.value = '';
      resetComposerHeight();
    }

    const history = chatHistoryForAPI(chat);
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

    if (!fromInput) {
      if (document.activeElement === input) input.focus({ preventScroll: true });
    } else {
      input.focus({ preventScroll: true });
    }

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
          currentStream.full = LOCAL_REPLY_NOTE + buildResponse(text, chat.model);
          currentStream.index = 0;
          scheduleChunk(120);
          return;
        }
        failStream(currentStream, assistantMessage.id, error && error.message);
      });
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
    const copyCode = event.target.closest('[data-action="copy-code"]');
    if (copyCode) copyCodeFromButton(copyCode);
  }

  function bindEvents() {
    els.newChatBtn.addEventListener('click', newChat);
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
    [els.renameDialog, els.confirmDialog, els.settingsDialog].forEach((dialog) => {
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
    renderAll();
    els.chatSearch.value = '';
    els.searchClear.hidden = true;
    resizeComposer();
    renderComposerState();
    if (activeChat()) scrollToBottom();
  }

  init();
})();
