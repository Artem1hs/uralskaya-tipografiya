(() => {
  'use strict';

  const get = (id) => document.getElementById(id);
  const panel = get('chat-panel');
  const launcher = document.querySelector('.chat-launch');
  const staticRequests = document.documentElement.hasAttribute('data-static-requests');
  const phoneLayout = window.matchMedia('(max-width: 680px), (pointer: coarse) and (max-height: 500px)');
  const viewport = window.visualViewport;
  const cookieSettings = get('site-cookie-settings');
  const createForm = get('chat-create-form');
  const formScroll = get('chat-create-fields');
  const service = createForm.elements.topic;
  const createFields = ['name', 'phone', 'email', 'topic', 'body'];
  const createTextFields = createFields.filter((name) => name !== 'topic');
  const createButton = get('chat-create-send');
  const callbackButton = get('chat-callback');
  const conversation = get('chat-conversation');
  const history = get('chat-history');
  const messages = get('messages');
  const threadScroll = get('chat-thread-scroll');
  const replyForm = get('chat-reply-form');
  const reply = get('chat-reply');
  const replyButton = get('chat-reply-send');
  const feedback = get('chat-status');
  const connection = get('chat-connection');
  const refreshButton = get('chat-refresh');
  const topicHeading = get('chat-request-topic');
  const manualLink = get('chat-manual-link');
  const linkInput = get('chat-private-link');
  const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  const statusLabels = { new: 'Новая', active: 'В работе', closed: 'Закрыта' };
  const storagePrefix = 'ural-print-chat-v1-';
  const storageFallback = new Map();
  const referenceLifetime = 30 * 24 * 60 * 60 * 1000;
  const sessionLifetime = 30 * 60 * 1000;
  const referencePrefix = 'request:';
  const revisionKey = 'clear-revision';
  const pollDelay = 3500;
  const hiddenPollDelay = 15000;
  const notifications = staticRequests ? null : window.UralNotifications?.create('customer');

  if (cookieSettings && typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(cookieSettings.getBoundingClientRect().height);
      launcher.style.setProperty('--chat-cookie-offset', `${height ? height + 8 : 0}px`);
    });
    observer.observe(cookieSettings);
  }

  function fitPhoneChat() {
    if (!viewport || !phoneLayout.matches || !panel.open) return;
    const keyboardInset = Math.floor(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    const layout = document.documentElement.style;
    layout.setProperty('--chat-viewport-height', `${Math.round(viewport.height)}px`);
    layout.setProperty('--chat-keyboard-inset', `${keyboardInset}px`);
  }

  viewport?.addEventListener('resize', fitPhoneChat);
  viewport?.addEventListener('scroll', fitPhoneChat);
  window.addEventListener('resize', fitPhoneChat);

  function load(scope, key, fallback) {
    const fallbackKey = scope + ':' + key;
    if (storageFallback.has(fallbackKey)) return storageFallback.get(fallbackKey) ?? fallback;
    try {
      return JSON.parse(window[scope].getItem(storagePrefix + key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  function save(scope, key, value) {
    const fallbackKey = scope + ':' + key;
    try {
      if (value === null) window[scope].removeItem(storagePrefix + key);
      else window[scope].setItem(storagePrefix + key, JSON.stringify(value));
      storageFallback.delete(fallbackKey);
    } catch {
      storageFallback.set(fallbackKey, value);
    }
  }

  function storedKeys(scope) {
    const keys = new Set();
    try {
      for (const key of Object.keys(window[scope])) {
        if (key.startsWith(storagePrefix)) keys.add(key.slice(storagePrefix.length));
      }
    } catch {
      // Web Storage can be blocked by the browser.
    }
    for (const key of storageFallback.keys()) {
      if (key.startsWith(scope + ':')) keys.add(key.slice(scope.length + 1));
    }
    return keys;
  }

  function recent(time, lifetime) {
    const age = Date.now() - time;
    return Number.isFinite(time) && age >= 0 && age < lifetime;
  }

  function loadSession(key, fallback) {
    const record = load('sessionStorage', key, null);
    if (record?.revision === browserRevision && recent(record.savedAt, sessionLifetime)) return record.value;
    if (record !== null) save('sessionStorage', key, null);
    return fallback;
  }

  function saveSession(key, value) {
    save('sessionStorage', key, value === null ? null : { revision: browserRevision, savedAt: Date.now(), value });
  }

  function expireSession() {
    for (const key of storedKeys('sessionStorage')) loadSession(key, null);
  }

  function isReference(ref) {
    return typeof ref?.id === 'string' && /^[A-Za-z0-9_-]{16}$/.test(ref.id)
      && typeof ref.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(ref.token);
  }

  function randomKey() {
    const bytes = window.crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  let browserRevision = storedRevision();

  function storedRevision() {
    const revision = load('localStorage', revisionKey, '');
    return typeof revision === 'string' && /^[A-Za-z0-9_-]{43}$/.test(revision) ? revision : '';
  }

  function unchangedRevision(revision) {
    return revision === browserRevision && revision === storedRevision();
  }

  function referenceKey(id, revision = browserRevision) {
    return referencePrefix + revision + ':' + id;
  }

  function readReferences() {
    const stored = [];
    for (const key of storedKeys('localStorage')) {
      if (!key.startsWith(referencePrefix)) continue;
      const ref = load('localStorage', key, null);
      // Another tab may already be writing valid entries for a newer revision.
      if (!isReference(ref) || key !== referenceKey(ref.id) || ref.revision !== browserRevision) continue;
      if (recent(ref.savedAt, referenceLifetime)) stored.push(ref);
      else save('localStorage', key, null);
    }
    stored.sort((first, second) => second.savedAt - first.savedAt || first.id.localeCompare(second.id));
    for (const ref of stored.slice(12)) save('localStorage', referenceKey(ref.id), null);
    return stored.slice(0, 12);
  }

  function migrateReferences() {
    const legacy = load('localStorage', 'requests', null);
    if (!Array.isArray(legacy)) return;
    if (browserRevision === '') {
      for (const [index, ref] of legacy.slice(0, 12).entries()) {
        if (!unchangedRevision('')) break;
        if (!isReference(ref) || load('localStorage', referenceKey(ref.id), null)) continue;
        save('localStorage', referenceKey(ref.id), {
          id: ref.id, token: ref.token, savedAt: Date.now() - index, revision: browserRevision,
        });
      }
    }
    save('localStorage', 'requests', null);
  }

  migrateReferences();
  expireSession();
  let references = readReferences();
  let pendingCreate = staticRequests ? null : loadSession('pending-create', null);
  let creating = false;
  let view = { type: 'compose' };
  let pollTimer;
  let pollRequest;
  const sending = new Set();
  let focusBeforeOpen;

  function setFeedback(text) {
    feedback.textContent = text;
  }

  function setConnection(text, canRefresh = false) {
    connection.hidden = !text;
    get('chat-connection-status').textContent = text;
    refreshButton.hidden = !canRefresh;
  }

  function renderHistory() {
    const options = [new Option('Выберите заявку', '', true, true)];
    options[0].disabled = true;
    options.push(...references.map(({ id }) => new Option(`№ ${id}`, id)));
    history.replaceChildren(...options);
    history.value = references.some(({ id }) => id === view.ref?.id) ? view.ref.id : '';
    get('chat-actions').hidden = !references.length && view.type === 'compose';
    get('chat-history-label').hidden = !references.length;
    get('chat-new').hidden = view.type === 'compose';
  }

  function remember(ref, revision = browserRevision) {
    if (!unchangedRevision(revision)) return;
    const key = referenceKey(ref.id, revision);
    save('localStorage', key, { id: ref.id, token: ref.token, savedAt: Date.now(), revision });
    if (!unchangedRevision(revision)) {
      save('localStorage', key, null);
      return;
    }
    references = readReferences();
    renderHistory();
    if (!pollRequest) schedulePoll();
  }

  function forget(ref) {
    const key = referenceKey(ref.id);
    if (load('localStorage', key, null)?.token === ref.token) save('localStorage', key, null);
    saveSession('reply-' + ref.id, null);
    saveSession('pending-reply-' + ref.id, null);
    saveSession('last-manager-message-' + ref.id, null);
    references = readReferences();
    renderHistory();
  }

  function stopPolling() {
    clearTimeout(pollTimer);
    pollRequest?.abort();
    pollRequest = null;
  }

  function createValues(form) {
    return Object.fromEntries(createFields.map((name) => [name, form.elements[name].value]));
  }

  function saveDraft() {
    const values = createValues(createForm);
    saveSession('draft', Object.values(values).some(Boolean) ? values : null);
  }

  function populateServices() {
    const catalog = get('services-data');
    const groups = catalog ? JSON.parse(catalog.textContent).groups : [];
    for (const group of groups) {
      const options = document.createElement('optgroup');
      options.label = group.title;
      options.append(new Option(group.title, group.title));
      for (const { title } of group.items) {
        if (title !== group.title) options.append(new Option(title, title));
      }
      service.append(options);
    }
    service.append(new Option('Сувениры с логотипом', 'Сувениры с логотипом'), new Option('Другое', 'Другое'));
  }

  function selectService(title = '') {
    const value = title.slice(0, 120).trim();
    service.querySelector('[data-prefilled]')?.remove();
    if (value && !Array.from(service.options).some((option) => option.value === value)) {
      const prefilled = new Option(value, value);
      prefilled.dataset.prefilled = '';
      service.options[0].after(prefilled);
    }
    service.value = value;
  }

  function renderCreateControls() {
    service.disabled = Boolean(pendingCreate);
    if (callbackButton) callbackButton.disabled = creating;
    for (const name of createTextFields) {
      createForm.elements[name].readOnly = Boolean(pendingCreate) && (name !== 'phone' || Boolean(pendingCreate.phone));
    }
    createButton.disabled = staticRequests || creating;
    createButton.firstChild.textContent = creating ? 'Отправляем… ' : 'Отправить заявку ';
  }

  function showCompose(title, draft, replace) {
    stopPolling();
    view = { type: 'compose' };
    saveSession('active', null);
    conversation.hidden = true;
    createForm.hidden = false;
    formScroll.scrollTop = 0;
    if (!pendingCreate && (title || draft)) {
      if (title) selectService(title);
      if (draft && (replace || !createForm.elements.body.value.trim())) createForm.elements.body.value = draft;
      saveDraft();
    }
    renderCreateControls();
    renderHistory();
    if (pendingCreate && !pendingCreate.phone) setFeedback('Укажите телефон, чтобы завершить отправку заявки.');
    else if (pendingCreate && !creating) setFeedback('Отправка не подтверждена. Нажмите «Отправить заявку» ещё раз.');
    else setFeedback('');
    schedulePoll();
  }

  function startConversation(ref) {
    stopPolling();
    view = { type: 'conversation', ref, ticket: null };
    saveSession('active', ref);
    createForm.hidden = true;
    conversation.hidden = false;
    threadScroll.scrollTop = 0;
    messages.replaceChildren();
    get('chat-request-number').textContent = ref ? `Заявка № ${ref.id}` : '';
    topicHeading.textContent = 'Переписка';
    const status = get('chat-request-status');
    status.textContent = '';
    delete status.dataset.status;
    get('chat-share').hidden = true;
    manualLink.hidden = true;
    linkInput.value = '';
    replyForm.hidden = true;
    reply.value = ref ? loadSession('reply-' + ref.id, '') : '';
    reply.readOnly = false;
    reply.setCustomValidity('');
    renderHistory();
    setFeedback('');
    setConnection(ref ? 'Открываем переписку…' : 'Ссылка на чат неполная. Проверьте, что скопировали её целиком.');
  }

  function pendingReply(ref) {
    return loadSession('pending-reply-' + ref.id, null);
  }

  function showReplyControls() {
    const pending = pendingReply(view.ref);
    if (pending) reply.value = pending.text;
    reply.readOnly = Boolean(pending);
    replyButton.disabled = sending.has(view.ref.id);
  }

  function renderMessage(message) {
    const bubble = document.createElement('article');
    bubble.className = `bubble ${message.author === 'customer' ? 'visitor' : 'agent'}`;
    bubble.dataset.messageId = message.id;
    const meta = document.createElement('div');
    meta.className = 'chat-message-meta';
    const author = document.createElement('span');
    author.textContent = message.author === 'customer' ? 'Вы' : 'Менеджер';
    meta.append(author);
    const date = new Date(message.createdAt);
    if (!Number.isNaN(date.valueOf())) {
      const time = document.createElement('time');
      time.dateTime = date.toISOString();
      time.textContent = dateFormat.format(date);
      meta.append(time);
    }
    const body = document.createElement('p');
    body.textContent = message.text;
    bubble.append(meta, body);
    return bubble;
  }

  function renderTicket(ticket, forceBottom = false) {
    const wasBottom = threadScroll.scrollHeight - threadScroll.scrollTop - threadScroll.clientHeight < 42;
    view.ticket = ticket;
    const status = get('chat-request-status');
    if (status.dataset.status !== ticket.status) {
      status.dataset.status = ticket.status;
      status.textContent = statusLabels[ticket.status] || 'Получена';
    }
    topicHeading.textContent = ticket.topic;
    const rendered = new Set(Array.from(messages.children, (message) => message.dataset.messageId));
    for (const message of ticket.messages) {
      if (!rendered.has(String(message.id))) messages.append(renderMessage(message));
    }
    get('chat-share').hidden = false;
    replyForm.hidden = ticket.status === 'closed';
    if (!replyForm.hidden) {
      showReplyControls();
    } else {
      if (pendingReply(view.ref)) setFeedback('');
      saveSession('pending-reply-' + view.ref.id, null);
      saveSession('reply-' + view.ref.id, null);
      reply.value = '';
    }
    setConnection('');
    if (wasBottom || forceBottom) threadScroll.scrollTop = threadScroll.scrollHeight;
  }

  async function request() {
    throw new Error('Чат и отправка заявок недоступны в этой версии сайта.');
  }

  function ticketPath(ref) {
    return '/' + encodeURIComponent(ref.id);
  }

  function lastManagerMessageId(ticket) {
    return ticket.messages.reduce((last, message) => (
      message.author === 'manager' ? Math.max(last, message.id) : last
    ), 0);
  }

  function observeManagerMessages(ref, lastMessageId, revision, prime = false) {
    if (!notifications || (lastMessageId !== null && !Number.isSafeInteger(lastMessageId))) return;
    const key = 'last-manager-message-' + ref.id;
    const previous = loadSession(key, null);
    const newest = lastMessageId ?? 0;
    saveSession(key, Math.max(previous ?? 0, newest));
    if (prime || previous === null || newest <= previous) return;
    notifications.notify('Новое сообщение от типографии', () => {
      if (!unchangedRevision(revision)) return;
      const saved = readReferences().find(({ id, token }) => id === ref.id && token === ref.token);
      if (!saved) return;
      if (view.ref?.id !== saved.id || view.ref.token !== saved.token) startConversation(saved);
      showPanel();
    });
  }

  function pollTargets() {
    const selected = panel.open && view.ref && (!document.hidden || notifications) && !sending.has(view.ref.id)
      ? view : null;
    const saved = notifications ? references.filter(({ id, savedAt }) => (
      id !== selected?.ref.id && !sending.has(id) && recent(savedAt, referenceLifetime)
    )) : [];
    return { selected, saved };
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (pollRequest) return;
    const { selected, saved } = pollTargets();
    if (selected || saved.length) {
      pollTimer = setTimeout(refreshTicket, document.hidden ? hiddenPollDelay : pollDelay);
    }
  }

  async function refreshSelected(selected, signal, revision) {
    const { ref } = selected;
    try {
      const ticket = await request(ticketPath(ref), { ref, signal });
      if (signal.aborted || !unchangedRevision(revision)) return;
      if (!selected.ticket) {
        remember(ref, revision);
        if (ticket.status !== 'closed' && pendingReply(ref)) {
          setFeedback('Отправка не подтверждена. Попробуйте ещё раз.');
        }
      }
      observeManagerMessages(ref, lastManagerMessageId(ticket), revision);
      renderTicket(ticket);
    } catch (error) {
      if (signal.aborted || !unchangedRevision(revision)) return;
      if ([401, 403, 404].includes(error.status)) {
        forget(ref);
        startConversation(null);
        setConnection('Чат недоступен. Проверьте личную ссылку или создайте новую заявку.');
        schedulePoll();
      } else {
        setConnection('Не удалось обновить переписку. Повторим автоматически.', true);
      }
    }
  }

  async function refreshSaved(saved, signal, revision) {
    const requests = saved.map(({ id, token }) => ({ id, token }));
    const { updates } = await request('/updates', { data: { requests }, signal });
    if (signal.aborted || !unchangedRevision(revision)) return;
    for (const { id, lastManagerMessageId } of updates) {
      const sent = saved.find(ref => ref.id === id);
      const current = references.find(ref => ref.id === id);
      if (sent && current?.token === sent.token) observeManagerMessages(current, lastManagerMessageId, revision);
    }
  }

  async function refreshTicket() {
    const { selected, saved } = pollTargets();
    if (!selected && !saved.length) return;
    stopPolling();
    const revision = browserRevision;
    const active = new AbortController();
    pollRequest = active;
    const jobs = [];
    if (selected) jobs.push(refreshSelected(selected, active.signal, revision));
    if (saved.length) jobs.push(refreshSaved(saved, active.signal, revision));
    await Promise.allSettled(jobs);
    if (pollRequest === active) {
      pollRequest = null;
      schedulePoll();
    }
  }

  function presentPanel() {
    panel.setAttribute('aria-modal', String(phoneLayout.matches));
    if (phoneLayout.matches) panel.showModal();
    else panel.show();
    fitPhoneChat();
  }

  function syncPanelMode() {
    if (!panel.open || panel.matches(':modal') === phoneLayout.matches
        || document.querySelector('dialog:modal:not(#chat-panel)')) return;
    const focused = document.activeElement;
    panel.close();
    presentPanel();
    if (focused && panel.contains(focused)) focused.focus({ preventScroll: true });
  }

  phoneLayout.addEventListener('change', syncPanelMode);
  document.addEventListener('close', (event) => {
    if (event.target !== panel) syncPanelMode();
  }, true);

  function showPanel() {
    if (!panel.open) {
      focusBeforeOpen = document.activeElement;
      presentPanel();
      launcher.setAttribute('aria-expanded', 'true');
      saveSession('open', true);
    }
    if (view.ref) void refreshTicket();
    else schedulePoll();
  }

  function open(title, draft, replace = false) {
    syncClearedDevice();
    references = readReferences();
    renderHistory();
    if (title || draft || pendingCreate) {
      showCompose(title, draft, replace);
    } else if (view.type === 'compose' && !createForm.elements.body.value.trim()) {
      const last = loadSession('active', null);
      const ref = isReference(last) ? last : references[0];
      if (ref) startConversation(ref);
    }
    showPanel();
  }

  function openChatLink() {
    const parameters = new URLSearchParams(location.hash.slice(1));
    const starting = parameters.get('new-chat') === '1';
    if (!parameters.has('chat') && !starting) return false;
    const ref = { id: parameters.get('chat'), token: parameters.get('key') };
    const title = (parameters.get('chat-topic') || '').slice(0, 120);
    const body = (parameters.get('chat-draft') || '').slice(0, 12000);
    for (const key of ['chat', 'key', 'new-chat', 'chat-topic', 'chat-draft']) parameters.delete(key);
    const siteRoute = parameters.size ? '#' + parameters : '';
    window.history.replaceState(window.history.state, '', location.pathname + location.search + siteRoute);
    if (starting && !ref.id) {
      open(title, body, true);
    } else {
      startConversation(isReference(ref) ? ref : null);
      showPanel();
    }
    return true;
  }

  function validateText(field, value, emptyMessage) {
    if (!value && emptyMessage) field.setCustomValidity(emptyMessage);
    else if (value.length > field.maxLength) field.setCustomValidity(`Сократите текст до ${field.maxLength} символов.`);
    else field.setCustomValidity('');
    return field.reportValidity();
  }

  function validateCreateForm(form, emptyBodyMessage = 'Опишите, что нужно изготовить.') {
    const values = createValues(form);
    for (const name of createFields) values[name] = values[name].trim();
    const { name, phone, body } = form.elements;
    if (!validateText(name, values.name, 'Укажите имя.')
        || !validateText(phone, values.phone, 'Укажите телефон.')
        || !validateText(body, values.body, emptyBodyMessage)) return null;
    if (!/^\+?[0-9 ()\u00a0\u202f-]+$/.test(values.phone) || !/^\d{10,15}$/.test(values.phone.replace(/\D/g, ''))) {
      phone.setCustomValidity('В номере телефона должно быть от 10 до 15 цифр.');
      phone.reportValidity();
      return null;
    }
    return values;
  }

  async function createRequest(form, command) {
    const consent = form.elements.consent_version;
    const revision = browserRevision;
    const ticket = await request('', { data: { ...command, consent_version: consent.checked ? consent.value : null } });
    const ref = { id: ticket.id, token: command.token };
    if (!isReference(ref)) throw new Error('Invalid chat reference');
    if (unchangedRevision(revision)) observeManagerMessages(ref, lastManagerMessageId(ticket), revision, true);
    return { ticket, ref };
  }

  function showCreatedRequest(ticket, ref, text) {
    const focusConversation = panel.open && panel.contains(document.activeElement);
    startConversation(ref);
    renderTicket(ticket, true);
    if (focusConversation) topicHeading.focus({ preventScroll: true });
    setFeedback(text);
    schedulePoll();
  }

  function writeFailure(error) {
    if (error.status === 429) return 'Повторите отправку чуть позже.';
    if ([400, 413, 422].includes(error.status)) return error.message || 'Проверьте поля формы и длину сообщения, затем повторите отправку.';
    return 'Отправка не подтверждена. Попробуйте ещё раз.';
  }

  function initProductRequestForm() {
    const form = get('product-request-form');
    if (!form) return;

    const section = get('product-request');
    const submit = get('product-request-send');
    const status = get('product-request-status');
    const openConversation = get('product-request-chat');
    const pendingKey = id => 'pending-detail-callback-' + id;
    let selection;
    let submitting = false;

    function renderControls() {
      submit.disabled = staticRequests || submitting;
      submit.querySelector('span').textContent = submitting ? 'Отправляем…' : 'Отправить заявку';
      for (const name of createTextFields) form.elements[name].readOnly = submitting;
    }

    form.addEventListener('input', event => {
      event.target.setCustomValidity('');
      if (!selection?.ref) status.textContent = '';
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (staticRequests || submitting || !selection?.id) return;
      const values = validateCreateForm(form, '');
      if (!values) return;

      const selected = selection;
      const key = pendingKey(selected.id);
      const pending = loadSession(key, null);
      const isRetry = pending && createFields.every(name => pending.values[name] === values[name]);
      const token = isRetry ? pending.token : randomKey();
      saveSession(key, { values, token });
      const revision = browserRevision;
      submitting = true;
      selected.ref = null;
      openConversation.hidden = true;
      status.textContent = 'Отправляем заявку…';
      renderControls();
      try {
        const { ref } = await createRequest(form, {
          ...values, token,
          topic: ('Обратный звонок — ' + values.topic).slice(0, 120),
          body: [`Перезвоните, пожалуйста.\n${values.topic}`, values.body].filter(Boolean).join('\n\n'),
        });
        if (!unchangedRevision(revision)) return;
        saveSession(key, null);
        remember(ref, revision);
        if (selection === selected) {
          selection.ref = ref;
          for (const name of createTextFields) form.elements[name].value = '';
          form.elements.consent_version.checked = false;
          status.textContent = 'Заявка на звонок отправлена. Менеджер перезвонит вам.';
          openConversation.hidden = false;
        }
      } catch (error) {
        if (!unchangedRevision(revision)) return;
        if ([400, 413, 422].includes(error.status)) {
          saveSession(key, null);
        }
        if (selection === selected) status.textContent = writeFailure(error);
      } finally {
        submitting = false;
        renderControls();
      }
    });
    openConversation.addEventListener('click', () => {
      if (!selection?.ref) return;
      startConversation(selection.ref);
      showPanel();
      topicHeading.focus({ preventScroll: true });
    });

    function select(id, title) {
      if (selection?.id === id) return;
      selection = { id };
      form.elements.consent_version.checked = false;
      section.hidden = !id;
      form.elements.topic.value = title;
      get('product-request-item').textContent = title;
      for (const name of createTextFields) {
        form.elements[name].value = '';
        form.elements[name].setCustomValidity('');
      }
      openConversation.hidden = true;
      status.textContent = '';
      const pending = id && !staticRequests ? loadSession(pendingKey(id), null) : null;
      if (pending) {
        for (const name of createTextFields) form.elements[name].value = pending.values[name];
        status.textContent = submitting ? 'Отправляем заявку…' : 'Отправка не подтверждена. Нажмите «Отправить заявку» ещё раз.';
      }
    }

    function clear() {
      if (selection) selection = { id: selection.id };
      for (const name of createTextFields) {
        form.elements[name].value = '';
        form.elements[name].setCustomValidity('');
      }
      form.elements.consent_version.checked = false;
      status.textContent = '';
      openConversation.hidden = true;
    }

    return { select, clear };
  }

  function initCallbackForm() {
    const dialog = get('chat-callback-dialog');
    if (!dialog) return;

    const form = get('chat-callback-form');
    const submit = get('chat-callback-send');
    const status = get('chat-callback-status');
    const topic = form.elements.topic;
    const choices = Array.from(service.children).slice(1);
    topic.append(...choices.map((choice) => choice.cloneNode(true)));

    let pending = staticRequests ? null : loadSession('pending-callback', null);
    let submitting = false;
    function renderControls() {
      topic.disabled = Boolean(pending);
      for (const name of createTextFields) form.elements[name].readOnly = Boolean(pending);
      submit.disabled = staticRequests || submitting;
      submit.firstChild.textContent = submitting ? 'Отправляем… ' : 'Отправить заявку ';
    }

    if (pending) {
      for (const name of createFields) form.elements[name].value = pending[name];
      status.textContent = 'Отправка не подтверждена. Нажмите «Отправить заявку» ещё раз.';
    }
    renderControls();

    for (const trigger of [callbackButton, get('header-callback')]) {
      trigger?.addEventListener('click', () => {
        if (!dialog.open) dialog.showModal();
      });
    }
    form.addEventListener('input', (event) => {
      event.target.setCustomValidity('');
      status.textContent = '';
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (staticRequests || submitting) return;
      if (!pending) {
        const values = validateCreateForm(form, 'Напишите, что нужно обсудить.');
        if (!values) return;
        pending = { ...values, callback: true, token: randomKey() };
        saveSession('pending-callback', pending);
      }
      const revision = browserRevision;
      submitting = true;
      renderControls();
      status.textContent = 'Отправляем заявку…';
      try {
        const { ticket, ref } = await createRequest(form, pending);
        if (!unchangedRevision(revision)) return;
        pending = null;
        saveSession('pending-callback', null);
        form.reset();
        const success = 'Заявка на звонок отправлена. Менеджер перезвонит вам.';
        if (dialog.open) {
          dialog.close();
          status.textContent = '';
          showCreatedRequest(ticket, ref, success);
          if (!panel.open) {
            showPanel();
            topicHeading.focus({ preventScroll: true });
          }
        } else {
          status.textContent = success;
        }
        remember(ref, revision);
      } catch (error) {
        if (!unchangedRevision(revision)) return;
        if ([400, 413, 422].includes(error.status)) {
          pending = null;
          saveSession('pending-callback', null);
        }
        status.textContent = writeFailure(error);
      } finally {
        submitting = false;
        renderControls();
      }
    });

    return () => {
      pending = null;
      form.reset();
      for (const name of createTextFields) form.elements[name].setCustomValidity('');
      status.textContent = '';
      renderControls();
    };
  }

  createForm.addEventListener('input', (event) => {
    event.target.setCustomValidity('');
    if (event.target.name !== 'consent_version') saveDraft();
    setFeedback('');
  });

  createForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (staticRequests || creating) return;
    if (!pendingCreate || !pendingCreate.phone) {
      const values = validateCreateForm(createForm);
      if (!values) return;
      pendingCreate = pendingCreate
        ? { ...pendingCreate, phone: values.phone }
        : { ...values, token: randomKey() };
      saveSession('pending-create', pendingCreate);
    }
    const revision = browserRevision;
    creating = true;
    renderCreateControls();
    setFeedback('Отправляем заявку…');
    const selected = view;
    try {
      const { ticket, ref } = await createRequest(createForm, pendingCreate);
      if (!unchangedRevision(revision)) return;
      pendingCreate = null;
      saveSession('pending-create', null);
      createForm.reset();
      selectService();
      saveSession('draft', null);
      if (view === selected || view.type === 'compose') {
        showCreatedRequest(ticket, ref, 'Заявка отправлена. Ответ менеджера появится здесь.');
      }
      remember(ref, revision);
    } catch (error) {
      if (!unchangedRevision(revision)) return;
      if ([400, 413, 422].includes(error.status)) {
        pendingCreate = null;
        saveSession('pending-create', null);
      }
      if (view.type === 'compose') setFeedback(writeFailure(error));
    } finally {
      creating = false;
      renderCreateControls();
    }
  });

  reply.addEventListener('input', () => {
    reply.setCustomValidity('');
    if (view.ref) saveSession('reply-' + view.ref.id, reply.value || null);
    setFeedback('');
  });

  reply.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && matchMedia('(pointer:fine)').matches) {
      event.preventDefault();
      replyForm.requestSubmit();
    }
  });

  replyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { ref } = view;
    if (!ref || replyForm.hidden || sending.has(ref.id)) return;
    const selected = view;
    const revision = browserRevision;
    let command = pendingReply(ref);
    if (!command) {
      const text = reply.value.trim();
      if (!validateText(reply, text, 'Напишите сообщение.')) return;
      command = { text, key: randomKey() };
      saveSession('pending-reply-' + ref.id, command);
    }
    stopPolling();
    sending.add(ref.id);
    showReplyControls();
    setFeedback('Отправляем сообщение…');
    let refreshAfterSend = false;
    try {
      const ticket = await request(ticketPath(ref) + '/messages', { ref, data: command });
      if (!unchangedRevision(revision)) return;
      saveSession('pending-reply-' + ref.id, null);
      saveSession('reply-' + ref.id, null);
      observeManagerMessages(ref, lastManagerMessageId(ticket), revision);
      if (view === selected) {
        reply.value = '';
        renderTicket(ticket, true);
        setFeedback('Сообщение отправлено.');
      }
    } catch (error) {
      if (!unchangedRevision(revision)) return;
      if ([400, 413, 422].includes(error.status)) saveSession('pending-reply-' + ref.id, null);
      if ([401, 403, 404].includes(error.status)) {
        forget(ref);
        if (view === selected) {
          startConversation(null);
          setConnection('Чат недоступен. Проверьте личную ссылку или создайте новую заявку.');
        }
      } else if (error.status === 409) {
        refreshAfterSend = true;
        saveSession('pending-reply-' + ref.id, null);
        saveSession('reply-' + ref.id, null);
        if (view === selected) {
          replyForm.hidden = true;
          setFeedback('Заявка закрыта. Сообщение не отправлено.');
        }
      } else if (view === selected) setFeedback(writeFailure(error));
    } finally {
      sending.delete(ref.id);
      if (view.ref?.id === ref.id) {
        if (view === selected && !refreshAfterSend) {
          showReplyControls();
          schedulePoll();
        } else {
          reply.value = loadSession('reply-' + ref.id, '');
          void refreshTicket();
        }
      } else schedulePoll();
    }
  });

  get('chat-copy').addEventListener('click', async () => {
    const selected = view;
    const { id, token } = selected.ref;
    const fragment = new URLSearchParams({ chat: id, key: token });
    const url = new URL('/#' + fragment, location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      if (view === selected) setFeedback('Ссылка скопирована.');
    } catch {
      if (view !== selected || !panel.open) return;
      manualLink.hidden = false;
      linkInput.value = url;
      linkInput.focus();
      linkInput.select();
      setFeedback('Скопируйте ссылку из поля «Личная ссылка».');
    }
  });

  function openNewRequest() {
    showCompose();
    showPanel();
    if (!phoneLayout.matches) {
      const nextField = pendingCreate && !pendingCreate.phone ? createForm.elements.phone : createForm.elements.name;
      nextField.focus({ preventScroll: true });
    }
  }

  get('chat-new').addEventListener('click', openNewRequest);
  get('contacts-request')?.addEventListener('click', openNewRequest);

  history.addEventListener('change', () => {
    const previousChoice = history.value;
    references = readReferences();
    const ref = references.find(({ id }) => id === previousChoice);
    if (!ref) {
      renderHistory();
      return;
    }
    startConversation(ref);
    void refreshTicket();
  });

  refreshButton.addEventListener('click', refreshTicket);
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || panel.matches(':modal')) return;
    event.preventDefault();
    panel.close();
  });
  panel.addEventListener('close', () => {
    if (panel.open) return;
    stopPolling();
    launcher.setAttribute('aria-expanded', 'false');
    saveSession('open', null);
    schedulePoll();
    const focused = document.activeElement;
    if (focused && focused !== document.body && !panel.contains(focused)) return;
    if (focusBeforeOpen instanceof HTMLElement && focusBeforeOpen !== document.body
        && focusBeforeOpen.getClientRects().length && !panel.contains(focusBeforeOpen)) {
      focusBeforeOpen.focus({ preventScroll: true });
    } else launcher.focus({ preventScroll: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (notifications) schedulePoll();
      else stopPolling();
    }
    else {
      syncClearedDevice();
      expireSession();
      references = readReferences();
      renderHistory();
      void refreshTicket();
    }
  });

  populateServices();
  const clearCallback = initCallbackForm();
  const productForm = initProductRequestForm();
  const draft = { ...loadSession('draft', {}), ...pendingCreate };
  selectService(typeof draft.topic === 'string' ? draft.topic : '');
  for (const name of createTextFields) {
    createForm.elements[name].value = typeof draft[name] === 'string' ? draft[name] : '';
  }
  renderCreateControls();
  renderHistory();
  notifications?.bindToggle(get('chat-sound-toggle'));
  window.UralPrintChat = { open, setProductRequest: productForm?.select };

  function clearDeviceChat(revision) {
    browserRevision = revision;
    for (const key of storedKeys('localStorage')) {
      if (!unchangedRevision(revision)) break;
      if (key === 'requests' || (key.startsWith(referencePrefix)
          && load('localStorage', key, null)?.revision !== revision)) save('localStorage', key, null);
    }
    for (const key of storedKeys('sessionStorage')) saveSession(key, null);
    references = readReferences();
    pendingCreate = null;
    createForm.reset();
    selectService();
    for (const name of createTextFields) createForm.elements[name].setCustomValidity('');
    clearCallback?.();
    productForm?.clear();
    startConversation(null);
    showCompose();
    setFeedback('Данные чата в браузере очищены. Отправленные заявки доступны по личным ссылкам.');
  }

  function syncClearedDevice() {
    const revision = storedRevision();
    if (revision !== browserRevision) clearDeviceChat(revision);
  }

  get('chat-clear-device').addEventListener('click', () => {
    if (!window.confirm('Очистить черновики и сохранённые ссылки на заявки в этом браузере? Отправленные заявки останутся в типографии.')) return;
    const revision = randomKey();
    save('localStorage', revisionKey, revision);
    clearDeviceChat(revision);
  });
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== window.localStorage) return;
    if (event.key === storagePrefix + revisionKey || event.key === null) {
      if (event.key === null) clearDeviceChat(storedRevision());
      else syncClearedDevice();
    } else if (event.key.startsWith(storagePrefix + referencePrefix)) {
      references = readReferences();
      renderHistory();
      if (!pollRequest) schedulePoll();
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    syncClearedDevice();
    expireSession();
    references = readReferences();
    renderHistory();
    void refreshTicket();
  });
  window.setInterval(() => {
    expireSession();
    if (references.some(({ savedAt }) => !recent(savedAt, referenceLifetime))) {
      references = readReferences();
      renderHistory();
    }
  }, 60_000);
  window.addEventListener('hashchange', openChatLink);
  document.addEventListener('DOMContentLoaded', () => {
    if (openChatLink()) return;
    if (!loadSession('open', false)) {
      schedulePoll();
      return;
    }
    const last = loadSession('active', null);
    if (isReference(last)) startConversation(last);
    else showCompose();
    showPanel();
  });
})();
