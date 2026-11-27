/* ============================================
   AskOli — Main Chat UI & Session Controller
   Uses Server-Managed Anonymous Session Cookies
   ============================================ */

document.addEventListener('DOMContentLoaded', () => {
  // ── DOM References: Chat Core ──
  const welcomeScreen = document.getElementById('welcome-screen');
  const chatConversation = document.getElementById('chat-conversation');
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const sendBtn = document.getElementById('send-btn');
  const newChatBtn = document.getElementById('new-chat-btn');
  const typingIndicator = document.getElementById('typing-indicator');
  const chatToast = document.getElementById('chat-toast');
  const voiceQuickToggle = document.getElementById('voice-quick-toggle');

  // ── State ──
  let isProcessing = false;
  let currentConversationId = null;
  let toastTimer = null;

  // ── Initialize Particle Background ──
  if (typeof Particles !== 'undefined') {
    Particles.init('particles-canvas');
  }

  // ── Initialize Session & Public Settings ──
  _updateVoiceBadge();
  _initSession();
  _syncPublicSettings();

  // ── Auto-resize Chat Textarea ──
  chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
  });

  // ── Enter key to send ──
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      _handleSendMessage();
    }
  });

  // ── Send button click ──
  sendBtn.addEventListener('click', _handleSendMessage);

  // ── New Chat Button ──
  newChatBtn.addEventListener('click', _startNewChat);

  // ── Voice & Speech Controls ──
  if (voiceQuickToggle) {
    voiceQuickToggle.addEventListener('click', () => {
      if (typeof VoiceEngine === 'undefined') return;
      const v = VoiceEngine.getSettings();
      const newEnabled = !v.enabled;
      VoiceEngine.saveSettings({ enabled: newEnabled });
      _updateVoiceBadge();
      _showToast(newEnabled ? '🔊 Voice speech enabled' : '🔇 Voice speech muted');
      if (!newEnabled) VoiceEngine.stop();
    });
  }

  // ============================================
  // Backend Session & Conversation Flow
  // ============================================

  async function _initSession() {
    try {
      const resp = await fetch('/api/session/init', {
        method: 'GET',
        credentials: 'same-origin'
      });
      if (!resp.ok) throw new Error('Failed to initialize session');
      const data = await resp.json();

      currentConversationId = data.activeConversationId || null;
      chatMessages.innerHTML = '';

      if (Array.isArray(data.messages) && data.messages.length > 0) {
        _showConversation();
        data.messages.forEach(msg => {
          _appendMessage(
            msg.role,
            msg.html || msg.content,
            Boolean(msg.html),
            msg.model_used || null,
            msg.id || null
          );
        });
      } else {
        chatConversation.classList.remove('active');
        welcomeScreen.classList.remove('hidden');
      }
    } catch (err) {
      console.error('Session initialization error:', err);
      _showToast('Unable to connect to AskOli server.');
    }
  }

  async function _syncPublicSettings() {
    try {
      const resp = await fetch('/api/settings/public', {
        method: 'GET',
        credentials: 'same-origin'
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.voice && typeof VoiceEngine !== 'undefined') {
        const local = VoiceEngine.getSettings();
        VoiceEngine.saveSettings({
          enabled: local.enabled, // preserve visitor's local mute toggle
          autoRead: Boolean(data.voice.autoRead),
          voiceURI: data.voice.voiceURI || '',
          rate: data.voice.rate || 1.0,
          pitch: data.voice.pitch || 1.0
        });
        _updateVoiceBadge();
      }
    } catch {
      // Non-fatal
    }
  }

  async function _handleSendMessage() {
    const text = chatInput.value.trim();
    if (!text || isProcessing) return;

    _showConversation();
    _appendMessage('user', text);

    chatInput.value = '';
    chatInput.style.height = 'auto';

    _showTyping();
    isProcessing = true;

    try {
      const resp = await fetch('/api/chat/message', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: currentConversationId,
          message: text
        })
      });

      const data = await resp.json();
      _hideTyping();

      if (!resp.ok) {
        _appendMessage('bot', `<p class="text-error" style="color:var(--status-error);">${_escapeHtml(data.error || 'Request failed.')}</p>`, true);
        return;
      }

      currentConversationId = data.conversationId;
      const bot = data.botMessage;
      const botMsgEl = _appendMessage('bot', bot.html, true, bot.modelUsed, bot.id);

      if (typeof VoiceEngine !== 'undefined') {
        const v = VoiceEngine.getSettings();
        if (v.enabled && v.autoRead) {
          const speakerBtn = botMsgEl ? botMsgEl.querySelector('.msg-speaker-btn') : null;
          if (speakerBtn) {
            VoiceEngine.toggleSpeakMessage(bot.content || bot.html, speakerBtn);
          }
        }
      }
    } catch (err) {
      _hideTyping();
      const errMsg = 'I encountered a connection error. Please try again.';
      _appendMessage('bot', `<p class="text-error" style="color:var(--status-error);">${errMsg}</p>`, true);
      console.error('Chat processing error:', err);
    } finally {
      isProcessing = false;
      chatInput.focus();
    }
  }

  async function _startNewChat() {
    if (isProcessing) return;
    try {
      const resp = await fetch('/api/chat/new', {
        method: 'POST',
        credentials: 'same-origin'
      });
      if (resp.ok) {
        const data = await resp.json();
        currentConversationId = data.conversationId;
      } else {
        currentConversationId = null;
      }
    } catch {
      currentConversationId = null;
    }

    if (typeof VoiceEngine !== 'undefined') {
      VoiceEngine.stop();
    }
    chatMessages.innerHTML = '';
    chatConversation.classList.remove('active');
    welcomeScreen.classList.remove('hidden');
    chatInput.value = '';
    chatInput.style.height = 'auto';
    chatInput.focus();
  }

  // ============================================
  // Message Rendering & UI Helpers
  // ============================================

  function _appendMessage(role, content, isHtml = false, modelUsed = null, messageId = null) {
    const messageEl = document.createElement('div');
    messageEl.className = `message ${role}`;

    if (role === 'bot') {
      const modelBadgeHtml = modelUsed ? `<span class="msg-model-badge">${_escapeHtml(modelUsed)}</span>` : '';
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const feedbackHtml = messageId ? `
        <button class="msg-feedback-btn" data-rating="helpful" title="Helpful">👍</button>
        <button class="msg-feedback-btn" data-rating="not_helpful" title="Not Helpful">👎</button>
      ` : '';

      messageEl.innerHTML = `
        <div class="message-avatar">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z"/>
            <path d="M16 14H8a4 4 0 0 0-4 4v2h16v-2a4 4 0 0 0-4-4z"/>
            <circle cx="12" cy="6" r="1.5" fill="currentColor"/>
          </svg>
        </div>
        <div class="message-bubble">
          <div class="message-meta">
            <div class="message-meta-left">
              ${modelBadgeHtml}
              <span style="color:var(--text-muted); font-size:10px;">${timeStr}</span>
            </div>
            <div class="message-meta-right">
              ${feedbackHtml}
              <button class="msg-speaker-btn" title="Read answer aloud (Text to Speech)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>
                </svg>
              </button>
            </div>
          </div>
          <div class="message-content">${isHtml ? content : _escapeHtml(content)}</div>
        </div>
      `;

      const speakerBtn = messageEl.querySelector('.msg-speaker-btn');
      if (speakerBtn && typeof VoiceEngine !== 'undefined') {
        speakerBtn.addEventListener('click', () => {
          VoiceEngine.toggleSpeakMessage(content, speakerBtn);
        });
      }

      if (messageId) {
        const fbBtns = messageEl.querySelectorAll('.msg-feedback-btn');
        fbBtns.forEach(btn => {
          btn.addEventListener('click', async () => {
            const rating = btn.dataset.rating;
            try {
              const resp = await fetch('/api/chat/feedback', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messageId, rating })
              });
              if (resp.ok) {
                fbBtns.forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');
                _showToast('Thank you for your feedback!');
              }
            } catch {
              // Ignore transient network errors
            }
          });
        });
      }
    } else {
      messageEl.innerHTML = `
        <div class="message-bubble">
          <div class="message-content">${_escapeHtml(content)}</div>
        </div>
      `;
    }

    chatMessages.appendChild(messageEl);
    _scrollToBottom();
    return messageEl;
  }

  function _showConversation() {
    welcomeScreen.classList.add('hidden');
    chatConversation.classList.add('active');
  }

  function _showTyping() {
    typingIndicator.classList.add('active');
    _scrollToBottom();
  }

  function _hideTyping() {
    typingIndicator.classList.remove('active');
  }

  function _scrollToBottom() {
    requestAnimationFrame(() => {
      chatConversation.scrollTop = chatConversation.scrollHeight;
    });
  }

  function _updateVoiceBadge() {
    if (!voiceQuickToggle || typeof VoiceEngine === 'undefined') return;
    const v = VoiceEngine.getSettings();
    if (v.enabled) {
      voiceQuickToggle.classList.remove('muted');
      voiceQuickToggle.classList.add('active');
      voiceQuickToggle.title = 'Voice Output Active — Click to Mute';
      const wave = voiceQuickToggle.querySelector('#voice-icon-waves');
      if (wave) wave.style.display = 'block';
    } else {
      voiceQuickToggle.classList.remove('active');
      voiceQuickToggle.classList.add('muted');
      voiceQuickToggle.title = 'Voice Output Muted — Click to Unmute';
      const wave = voiceQuickToggle.querySelector('#voice-icon-waves');
      if (wave) wave.style.display = 'none';
    }
  }

  function _showToast(msg) {
    chatToast.textContent = msg;
    chatToast.className = 'toast visible';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      chatToast.classList.remove('visible');
    }, 3000);
  }

  function _escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
});
