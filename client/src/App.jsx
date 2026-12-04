import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export default function App() {
  const hasResetToken = new URLSearchParams(window.location.search).has('token');
  const [mode, setMode] = useState('login');
  const [authView, setAuthView] = useState(() => new URLSearchParams(window.location.search).has('token') ? 'reset' : 'login');
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [form, setForm] = useState({ username: '', displayName: '', email: '', password: '' });
  const [token, setToken] = useState(() => hasResetToken ? '' : (localStorage.getItem('wazzupp_token') || ''));
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(Boolean(localStorage.getItem('wazzupp_token')) && !hasResetToken);
  const [message, setMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [activeChat, setActiveChat] = useState(null);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const [profilePerson, setProfilePerson] = useState(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({ displayName: '', status: '' });
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef(null);
  const [contactNickname, setContactNickname] = useState('');
  const [nicknameMap, setNicknameMap] = useState({});
  const [openingChat, setOpeningChat] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [selectedImageFile, setSelectedImageFile] = useState(null);
  const [selectedImagePreview, setSelectedImagePreview] = useState('');
  const [viewingImage, setViewingImage] = useState('');
  const imageInputRef = useRef(null);
  const [chatError, setChatError] = useState('');
  const socketRef = useRef(null);
  const activeChatRef = useRef(null);

  useEffect(() => {
    if (!token || !user) return undefined;

    const socket = io(API_URL, { auth: { token } });
    socketRef.current = socket;
    socket.on('presence:update', ({ userId, isOnline }) => {
      setSearchResults((current) => current.map((person) =>
        person._id === userId ? { ...person, isOnline } : person
      ));
    });

    socket.on('message:new', (incoming) => {
      if (activeChatRef.current?.conversation?._id !== incoming.conversation) return;
      setMessages((current) => current.some((item) => item._id === incoming._id) ? current : [...current, incoming]);
    });

    socket.on('notification:new', ({ conversationId, message: incoming }) => {
      if (activeChatRef.current?.conversation?._id === conversationId) {
        setMessages((current) => current.some((item) => item._id === incoming._id) ? current : [...current, incoming]);
        fetch(`${API_URL}/api/conversations/${conversationId}/read`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
      fetch(`${API_URL}/api/conversations`, { headers: { Authorization: `Bearer ${token}` } })
        .then((response) => response.json())
        .then((data) => { if (data.success) setConversations(data.conversations || []); })
        .catch(() => {});
      if (document.visibilityState !== 'visible' && incoming.sender?._id !== user?._id && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(incoming.sender?.displayName || incoming.sender?.username || 'New message', {
          body: incoming.content,
          tag: conversationId,
        });
      }
    });

    socket.on('connect_error', (error) => {
      console.error('Wazzupp live presence connection failed:', error.message);
    });

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [token, user]);

  useEffect(() => {
    if (!token) {
      setCheckingSession(false);
      return;
    }
    fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Session expired. Please log in again.');
        setUser(data.user);
      })
      .catch((error) => {
        localStorage.removeItem('wazzupp_token');
        setToken('');
        setMessage(error.message);
      })
      .finally(() => setCheckingSession(false));
  }, [token]);

  useEffect(() => {
    if (!token || !user) {
      setConversations([]);
      return;
    }
    fetch(`${API_URL}/api/conversations`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Unable to load chats.');
        setConversations(data.conversations || []);
      })
      .catch((error) => console.error('Unable to load Wazzupp chats:', error.message));
  }, [token, user]);

  useEffect(() => {
    const handlePopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!user) return;
    const match = currentPath.match(/^\/chat\/([a-f\d]{24})\/?$/i);
    if (match) {
      const conversation = conversations.find((item) => item._id === match[1]);
      if (conversation) {
        const person = conversation.otherMember || conversation.members?.find((member) => member._id !== user._id);
        if (person) setActiveChat((current) => current?.conversation?._id === conversation._id ? current : { conversation, person });
      }
    } else if (currentPath === '/' || currentPath === '') {
      setActiveChat(null);
      setProfilePerson(null);
      setEditingProfile(false);
    }
  }, [currentPath, conversations, user]);

  useEffect(() => {
    activeChatRef.current = activeChat;
    if (!activeChat?.conversation?._id) {
      setMessages([]);
      setDraft('');
      setChatError('');
      return undefined;
    }

    const conversationId = activeChat.conversation._id;
    socketRef.current?.emit('conversation:join', conversationId);
    setMessages([]);
    setChatError('');

    fetch(`${API_URL}/api/conversations/${conversationId}/messages`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Unable to load messages.');
        setMessages(data.messages || []);
        await fetch(`${API_URL}/api/conversations/${conversationId}/read`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
        });
        fetch(`${API_URL}/api/conversations`, { headers: { Authorization: `Bearer ${token}` } })
          .then((response) => response.json())
          .then((result) => { if (result.success) setConversations(result.conversations || []); })
          .catch(() => {});
      })
      .catch((error) => setChatError(error.message || 'Unable to load messages.'));

    return () => {
      socketRef.current?.emit('conversation:leave', conversationId);
    };
  }, [activeChat, token]);

  useEffect(() => {
    if (!token || !user) return;
    setProfileForm({ displayName: user.displayName || '', status: user.status || '' });
    fetch(`${API_URL}/api/users/nicknames`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => response.json())
      .then((data) => { if (data.success) { const next = {}; (data.nicknames || []).forEach((entry) => { next[entry.contact] = entry.nickname; }); setNicknameMap(next); } })
      .catch(() => {});
  }, [token, user]);

  function nameFor(person) { return nicknameMap[person?._id] || person?.displayName || person?.username || 'Wazzupp user'; }

  function renderAvatar(person, className = 'avatar-placeholder') {
    const label = person?.displayName || person?.username || 'Wazzupp user';
    return person?.avatar
      ? <img className={className + ' avatar-image'} src={person.avatar} alt={label} />
      : <span className={className}>{label.slice(0, 1).toUpperCase()}</span>;
  }

  async function uploadAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setMessage('Choose a JPG, PNG, WEBP, or GIF image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setMessage('Profile pictures must be 5 MB or smaller.');
      return;
    }
    setAvatarUploading(true);
    setMessage('');
    try {
      const uploadData = new FormData();
      uploadData.append('file', file);
      const uploadResponse = await fetch(`${API_URL}/api/users/avatar/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: uploadData,
      });
      const saved = await uploadResponse.json();
      if (!uploadResponse.ok) throw new Error(saved.message || 'Unable to upload your profile picture.');
      setUser(saved.user);
      setMessage('Profile picture updated!');
    } catch (error) {
      setMessage(error.message || 'Unable to upload your profile picture.');
    } finally {
      setAvatarUploading(false);
    }
  }

  async function saveProfile(event) {
    event.preventDefault(); setLoading(true); setMessage('');
    try {
      const response = await fetch(`${API_URL}/api/users/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(profileForm) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to update profile.');
      setUser(data.user); setEditingProfile(false); setMessage('Profile updated successfully.');
    } catch (error) { setMessage(error.message || 'Unable to update profile.'); } finally { setLoading(false); }
  }

  async function saveContactNickname(event) {
    event.preventDefault(); if (!profilePerson) return; setLoading(true); setMessage('');
    try {
      const response = await fetch(`${API_URL}/api/users/${profilePerson._id}/nickname`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ nickname: contactNickname }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.message || 'Unable to save nickname.');
      setNicknameMap((current) => { const next = { ...current }; if (data.nickname) next[profilePerson._id] = data.nickname; else delete next[profilePerson._id]; return next; });
      setMessage(data.nickname ? 'Private nickname saved.' : 'Private nickname removed.');
    } catch (error) { setMessage(error.message || 'Unable to save nickname.'); } finally { setLoading(false); }
  }
  function chooseChatImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setChatError('Choose a JPG, PNG, WEBP, or GIF image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setChatError('Images must be 8 MB or smaller.');
      return;
    }
    setChatError('');
    setSelectedImageFile(file);
    setSelectedImagePreview(URL.createObjectURL(file));
  }

  function clearSelectedImage() {
    if (selectedImagePreview) URL.revokeObjectURL(selectedImagePreview);
    setSelectedImageFile(null);
    setSelectedImagePreview('');
  }

  async function sendMessage(event) {
    event.preventDefault();
    const content = draft.trim();
    const conversationId = activeChat?.conversation?._id;
    if (!conversationId || sendingMessage || (!content && !selectedImageFile)) return;

    setSendingMessage(true);
    setChatError('');
    try {
      let response;
      if (selectedImageFile) {
        const uploadData = new FormData();
        uploadData.append('file', selectedImageFile);
        if (content) uploadData.append('caption', content);
        response = await fetch(`${API_URL}/api/conversations/${conversationId}/images`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: uploadData,
        });
      } else {
        response = await fetch(`${API_URL}/api/conversations/${conversationId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ content }),
        });
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to send message.');
      setMessages((current) => current.some((item) => item._id === data.message._id) ? current : [...current, data.message]);
      setDraft('');
      clearSelectedImage();
    } catch (error) {
      setChatError(error.message || 'Unable to send message.');
    } finally {
      setSendingMessage(false);
    }
  }

  function updateField(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`${API_URL}/api/auth/${mode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Something went wrong.');
      localStorage.setItem('wazzupp_token', data.token);
      setUser(data.user);
      setToken(data.token);
      setForm({ username: '', displayName: '', email: '', password: '' });
    } catch (error) {
      setMessage(error.message || 'Unable to connect to Wazzupp. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(event) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(API_URL + '/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail || form.email }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to send reset instructions.');
      setMessage(data.message || 'If an account exists for that email, reset instructions will be sent shortly.');
    } catch (error) {
      setMessage(error.message || 'Unable to request a password reset.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(event) {
    event.preventDefault();
    if (resetPassword !== resetPasswordConfirm) {
      setMessage('The passwords do not match.');
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const resetToken = new URLSearchParams(window.location.search).get('token');
      const response = await fetch(API_URL + '/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password: resetPassword }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to reset your password.');
      setMessage(data.message || 'Password updated. You can now log in.');
      setResetPassword('');
      setResetPasswordConfirm('');
      localStorage.removeItem('wazzupp_token');
      window.history.replaceState({}, '', window.location.pathname);
      setAuthView('login');
      setMode('login');
    } catch (error) {
      setMessage(error.message || 'Unable to reset your password.');
    } finally {
      setLoading(false);
    }
  }

  async function enableNotifications() {
    if (!('Notification' in window)) {
      setSearchMessage('This browser does not support notifications.');
      return;
    }
    const permission = await Notification.requestPermission();
    setSearchMessage(permission === 'granted' ? 'Desktop notifications enabled.' : 'Notifications were not enabled. You can change this in browser settings.');
  }

  async function handleSearch(event) {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchMessage('Enter at least 2 characters to search.');
      setSearchResults([]);
      return;
    }
    setSearchLoading(true);
    setSearchMessage('');
    try {
      const response = await fetch(`${API_URL}/api/users/search?q=${encodeURIComponent(query)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Search failed.');
      setSearchResults(data.users || []);
      if (!data.users?.length) setSearchMessage('No users found. Try another name or username.');
    } catch (error) {
      setSearchMessage(error.message || 'Unable to search right now.');
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  }

  function navigateToConversation(conversation, person) {
    const nextPath = `/chat/${conversation._id}`;
    if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath);
    setCurrentPath(nextPath);
    setProfilePerson(null);
    setEditingProfile(false);
    setActiveChat({ conversation, person });
  }

  function navigateToInbox() {
    if (window.location.pathname !== '/') window.history.pushState({}, '', '/');
    setCurrentPath('/');
    setActiveChat(null);
    setProfilePerson(null);
    setEditingProfile(false);
  }

  async function openChat(person) {
    setOpeningChat(true);
    setSearchMessage('');
    try {
      const response = await fetch(`${API_URL}/api/conversations/private/${person._id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to open this chat.');
      navigateToConversation(data.conversation, person);
      setContactNickname(nicknameMap[person._id] || '');
      fetch(`${API_URL}/api/conversations`, { headers: { Authorization: `Bearer ${token}` } })
        .then((response) => response.json())
        .then((result) => { if (result.success) setConversations(result.conversations || []); })
        .catch(() => {});
    } catch (error) {
      setSearchMessage(error.message || 'Unable to open this chat right now.');
    } finally {
      setOpeningChat(false);
    }
  }

  function logout() {
    localStorage.removeItem('wazzupp_token');
    setToken('');
    setUser(null);
    setActiveChat(null);
    setProfilePerson(null);
    setEditingProfile(false);
    setMessage('');
    setMode('login');
  }

  if (checkingSession) {
    return <main className="app-shell"><section className="welcome-card"><img className="brand-mark brand-logo" src="/images/Wazzupp%20Logo.png" alt="Wazzupp" /><p className="subtitle">Restoring your session…</p></section></main>;
  }

  if (user) {
    const selectedConversationId = activeChat?.conversation?._id;
    const selectedPerson = activeChat?.person;
    return (
      <main className={`messenger-shell${activeChat || profilePerson || editingProfile ? ' chat-selected' : ''}`}>
        <aside className="chat-sidebar">
          <header className="sidebar-topbar">
            <div className="sidebar-brand"><img className="brand-mark brand-logo" src="/images/Wazzupp%20Logo.png" alt="Wazzupp" /><div><strong>Wazzupp<span>.</span></strong><small>Stay connected</small></div></div>
            <div className="sidebar-actions"><button className="icon-button" onClick={enableNotifications} aria-label="Enable notifications" title="Enable notifications">♧</button><button className="icon-button" onClick={logout} aria-label="Log out" title="Log out">↗</button></div>
          </header>

          <form className="sidebar-search" onSubmit={handleSearch}>
            <span>⌕</span>
            <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search people or chats..." aria-label="Search people or chats" />
            <button type="submit" disabled={searchLoading} aria-label="Search">{searchLoading ? '…' : '↵'}</button>
          </form>
          {searchMessage && <p className="sidebar-search-message">{searchMessage}</p>}
          {searchResults.length > 0 && (
            <section className="sidebar-search-results">
              <div className="sidebar-section-label">PEOPLE</div>
              {searchResults.map((person) => (
                <article className="sidebar-person" key={person._id}>
                  <button className="sidebar-person-main" onClick={() => openChat(person)}>
                    {renderAvatar(person)}
                    <span className="sidebar-person-copy"><strong>{nameFor(person)}</strong><small>@{person.username}</small></span>
                    <i className={person.isOnline ? 'online-dot online' : 'online-dot'} />
                  </button>
                  <button className="mini-profile-button" onClick={() => { setProfilePerson(person); setContactNickname(nicknameMap[person._id] || ''); setActiveChat(null); }} aria-label={`View ${person.username}'s profile`}>···</button>
                </article>
              ))}
            </section>
          )}

          <div className="sidebar-section-heading"><span>CHATS</span><span className="chat-count">{conversations.length}</span></div>
          <div className="conversation-list">
            {conversations.length === 0 && <div className="sidebar-empty">Your recent conversations will appear here.</div>}
            {conversations.map((conversation) => {
              const person = conversation.otherMember || conversation.members?.find((member) => member._id !== user._id);
              if (!person) return null;
              const preview = conversation.latestMessage?.content || 'Start a conversation';
              const unreadCount = conversation.unreadCount || 0;
              return (
                <button className={`conversation-list-item${selectedConversationId === conversation._id ? ' selected' : ''}${unreadCount > 0 ? ' has-unread' : ''}`} key={conversation._id} onClick={() => navigateToConversation(conversation, person)}>
                  <span className="avatar-wrap">{renderAvatar(person)}<i className={person.isOnline ? 'online-dot online' : 'online-dot'} /></span>
                  <span className="conversation-list-copy"><strong>{nameFor(person)}</strong><small>{preview}</small></span>
                  <span className="conversation-list-trailing"><span className="conversation-list-meta">{conversation.latestMessage ? new Date(conversation.latestMessage.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : ''}</span>{unreadCount > 0 && <span className="unread-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}</span>
                </button>
              );
            })}
          </div>
          <footer className="sidebar-account">
            {renderAvatar(user)}
            <span><strong>{user.displayName || user.username}</strong><small>@{user.username}</small></span>
            <button className="icon-button" onClick={() => { setEditingProfile(true); setProfilePerson(null); setActiveChat(null); setProfileForm({ displayName: user.displayName || '', status: user.status || '' }); }} aria-label="Edit profile" title="Edit profile">✎</button>
          </footer>
        </aside>

        <section className="chat-main">
          {editingProfile ? (
            <div className="chat-welcome profile-main">
              <button className="back-button mobile-back" onClick={() => setEditingProfile(false)}>← Back</button>
              {renderAvatar(user, "avatar-placeholder profile-large-avatar")}
              <input ref={avatarInputRef} className="avatar-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={uploadAvatar} />
              <button className="secondary-button avatar-upload-button" type="button" onClick={() => avatarInputRef.current?.click()} disabled={avatarUploading}>{avatarUploading ? "Uploading picture…" : user.avatar ? "Change profile picture" : "Upload profile picture"}</button>
              <h2>Edit your profile</h2>
              <form className="profile-edit-form" onSubmit={saveProfile}>
                <label>Public display name<input maxLength={40} value={profileForm.displayName} onChange={(event) => setProfileForm((current) => ({ ...current, displayName: event.target.value }))} placeholder="Your name" /></label>
                <label>About / status<input maxLength={120} value={profileForm.status} onChange={(event) => setProfileForm((current) => ({ ...current, status: event.target.value }))} placeholder="Hey there! I am using Wazzupp." /></label>
                <button className="primary-button profile-message-button" type="submit" disabled={loading}>{loading ? 'Saving…' : 'Save profile'}</button>
              </form>
              {message && <p className="profile-feedback">{message}</p>}
            </div>
          ) : profilePerson ? (
            <div className="chat-welcome profile-main">
              <button className="back-button mobile-back" onClick={() => setProfilePerson(null)}>← Back</button>
              {renderAvatar(profilePerson, "avatar-placeholder profile-large-avatar")}
              <h2>{nameFor(profilePerson)}</h2>
              <p className="profile-public-name">Public name: {profilePerson.displayName || profilePerson.username}</p>
              <form className="profile-edit-form nickname-form" onSubmit={saveContactNickname}>
                <label>Your private nickname<input maxLength={40} value={contactNickname} onChange={(event) => setContactNickname(event.target.value)} placeholder="Only you can see this nickname" /></label>
                <button className="primary-button profile-message-button" type="submit" disabled={loading}>{loading ? 'Saving…' : 'Save private nickname'}</button>
              </form>
              {message && <p className="profile-feedback">{message}</p>}
              <p className="profile-username">@{profilePerson.username}</p>
              <p className={profilePerson.isOnline ? 'profile-presence online' : 'profile-presence'}>{profilePerson.isOnline ? 'Online now' : 'Offline'}</p>
              <p className="profile-status">{profilePerson.status || 'Hey there! I am using Wazzupp.'}</p>
              <button className="primary-button profile-message-button" onClick={() => openChat(profilePerson)} disabled={openingChat}>{openingChat ? 'Opening chat…' : 'Message'}</button>
            </div>
          ) : activeChat ? (
            <>
              <header className="chat-main-header">
                <button className="back-button mobile-back" onClick={navigateToInbox}>←</button>
                <button className="chat-header-person" onClick={() => { setProfilePerson(selectedPerson); setContactNickname(nicknameMap[selectedPerson._id] || ''); setActiveChat(null); }}>
                  {renderAvatar(selectedPerson)}
                  <span><strong>{nameFor(selectedPerson)}</strong><small>{selectedPerson.isOnline ? 'Online' : 'Offline'}</small></span>
                </button>
                <button className="icon-button" onClick={() => { setProfilePerson(selectedPerson); setActiveChat(null); }} aria-label="View profile">···</button>
              </header>
              <div className="chat-messages" aria-live="polite">
                {messages.length === 0 && !chatError && (
                  <div className="empty-chat"><div className="empty-chat-icon">✦</div><h2>Your conversation starts here.</h2><p>Send a message to get things going.</p></div>
                )}
                {messages.map((item) => {
                  const mine = item.sender?._id === user._id;
                  return (
                    <div className={mine ? 'message-row mine' : 'message-row'} key={item._id}>
                      <div className="message-bubble">
                        {!mine && <span className="message-sender">{item.sender?.displayName || item.sender?.username || selectedPerson.username}</span>}
                        {item.attachments?.map((attachment, index) => (
                          <button className="message-image-button" type="button" key={attachment.publicId || index} onClick={() => setViewingImage(attachment.url)} aria-label="Open image full screen">
                            <img className="message-image" src={attachment.url} alt="Shared image" loading="lazy" />
                          </button>
                        ))}
                        {item.content && <p className="message-caption">{item.content}</p>}
                        <time>{new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                      </div>
                    </div>
                  );
                })}
                {chatError && <p className="chat-error" role="alert">{chatError}</p>}
              </div>
              {selectedImagePreview && (
                <div className="image-preview-tray">
                  <img src={selectedImagePreview} alt="Preview of image to send" />
                  <span>{selectedImageFile?.name}</span>
                  <button type="button" onClick={clearSelectedImage} aria-label="Remove selected image">×</button>
                </div>
              )}
              <form className="message-composer" onSubmit={sendMessage}>
                <input ref={imageInputRef} className="chat-image-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={chooseChatImage} />
                <button className="attach-image-button" type="button" onClick={() => imageInputRef.current?.click()} disabled={sendingMessage} aria-label="Attach image" title="Attach image">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m4 16 5-5 4 4 2-2 5 5"/></svg>
                </button>
                <input className="message-composer-input" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message…" aria-label="Write a message" maxLength={5000} autoComplete="off" />
                <button className="message-send-button" type="submit" disabled={(!draft.trim() && !selectedImageFile) || sendingMessage} aria-label="Send message" title="Send message">
                  {sendingMessage ? <span className="send-loading-dot">…</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-5 16-3-6-8-2Z"/><path d="m12 14 8-10"/></svg>}
                </button>
              </form>
              {viewingImage && (
                <div className="image-lightbox" role="dialog" aria-modal="true" aria-label="Image viewer" onClick={() => setViewingImage('')}>
                  <button type="button" className="image-lightbox-close" onClick={() => setViewingImage('')} aria-label="Close image">×</button>
                  <img src={viewingImage} alt="Shared image full screen" onClick={(event) => event.stopPropagation()} />
                </div>
              )}
            </>
          ) : (
            <div className="chat-welcome">
              <div className="welcome-illustration">✦</div>
              <h1>Welcome to Wazzupp<span>.</span></h1>
              <p>Select a conversation to start messaging, or search for someone new.</p>
            </div>
          )}
        </section>
      </main>
    );
  }

  if (user && profilePerson) {
    return (
      <main className="app-shell">
        <section className="welcome-card profile-card">
          <button className="back-button" onClick={() => setProfilePerson(null)}>← Back to people</button>
          <div className="avatar-placeholder profile-large-avatar">{(profilePerson.displayName || profilePerson.username).slice(0, 1).toUpperCase()}</div>
          <h2>{profilePerson.displayName || profilePerson.username}</h2>
          <p className="profile-username">@{profilePerson.username}</p>
          <p className={profilePerson.isOnline ? 'profile-presence online' : 'profile-presence'}>{profilePerson.isOnline ? 'Online now' : 'Offline'}</p>
          <p className="profile-status">{profilePerson.status || 'Hey there! I am using Wazzupp.'}</p>
          <button className="primary-button" onClick={() => openChat(profilePerson)} disabled={openingChat}>{openingChat ? 'Opening chat…' : 'Message'}</button>
        </section>
      </main>
    );
  }

  if (user) {
    return (
      <main className="app-shell">
        <section className="welcome-card account-card">
          <img className="brand-mark brand-logo" src="/images/Wazzupp%20Logo.png" alt="Wazzupp" />
          <p className="eyebrow">WELCOME TO WAZZUPP</p>
          <h1>Hey, {user.displayName || user.username}<span>.</span></h1>
          <p className="subtitle">Your account is ready. Real-time conversations are coming next.</p>
          <div className="account-details"><span>Your username · @{user.username}</span><strong>{user.email}</strong></div>
          <section className="user-search">
            <h2>Find people</h2>
            <p>Search by display name or username.</p>
            <form onSubmit={handleSearch}>
              <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search people…" aria-label="Search by name or username" minLength="2" />
              <button className="primary-button" type="submit" disabled={searchLoading}>{searchLoading ? 'Searching…' : 'Search'}</button>
            </form>
            {searchMessage && <p className="search-message">{searchMessage}</p>}
            {searchResults.length > 0 && <div className="search-results">{searchResults.map((person) => <article className="user-result user-result-clickable" key={person._id} onClick={() => openChat(person)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openChat(person); }} role="button" tabIndex={0} aria-label={`Open chat with ${person.displayName || person.username}`}><button className="avatar-placeholder avatar-button" onClick={(event) => { event.stopPropagation(); setProfilePerson(person); }} aria-label={`View ${person.displayName || person.username}'s profile`}>{(person.displayName || person.username).slice(0, 1).toUpperCase()}</button><div className="user-result-copy"><strong>{person.displayName || person.username}</strong><span>@{person.username}</span></div><span className={person.isOnline ? 'presence online' : 'presence'}>{person.isOnline ? 'Online' : 'Offline'}</span><span className="result-arrow">›</span></article>)}</div>}
          </section>
          <button className="secondary-button" onClick={logout}>Log out</button>
        </section>
      </main>
    );
  }

  const resetTokenPresent = new URLSearchParams(window.location.search).has("token");

  return (
    <main className="app-shell">
      <section className="welcome-card auth-card">
        <img className="brand-mark brand-logo" src="/images/Wazzupp%20Logo.png" alt="Wazzupp" />
        <p className="eyebrow">REAL-TIME MESSAGING</p>
        <h1>Wazzupp<span>.</span></h1>
        <p className="subtitle">Your conversations, instantly.</p>
        {authView === "forgot" ? (
          <>
            <h2 className="auth-subheading">Forgot your password?</h2>
            <p className="auth-description">Enter your account email and we will send a secure reset link if an account exists.</p>
            <form onSubmit={handleForgotPassword}>
              <label>Email address<input type="email" value={forgotEmail || form.email} onChange={(event) => setForgotEmail(event.target.value)} placeholder="you@example.com" required autoComplete="email" /></label>
              {message && <p className="form-message" role="status">{message}</p>}
              <button className="primary-button" type="submit" disabled={loading}>{loading ? "Sending…" : "Send reset link"}</button>
              <button className="text-button" type="button" onClick={() => { setAuthView("login"); setMessage(""); }}>Back to log in</button>
            </form>
          </>
        ) : authView === "reset" || resetTokenPresent ? (
          <>
            <h2 className="auth-subheading">Create a new password</h2>
            <p className="auth-description">Choose a new password with at least 8 characters.</p>
            <form onSubmit={handleResetPassword}>
              <label>New password<input type="password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} minLength="8" required autoComplete="new-password" /></label>
              <label>Confirm new password<input type="password" value={resetPasswordConfirm} onChange={(event) => setResetPasswordConfirm(event.target.value)} minLength="8" required autoComplete="new-password" /></label>
              {message && <p className="form-message" role="alert">{message}</p>}
              <button className="primary-button" type="submit" disabled={loading}>{loading ? "Updating…" : "Update password"}</button>
              <button className="text-button" type="button" onClick={() => { window.history.replaceState({}, "", window.location.pathname); setAuthView("login"); setMessage(""); }}>Back to log in</button>
            </form>
          </>
        ) : (
          <>
            <div className="mode-switch" role="tablist" aria-label="Account access">
              <button className={mode === "login" ? "mode active" : "mode"} onClick={() => { setMode("login"); setMessage(""); }}>Log in</button>
              <button className={mode === "register" ? "mode active" : "mode"} onClick={() => { setMode("register"); setMessage(""); }}>Create account</button>
            </div>
            <form onSubmit={handleSubmit}>
              {mode === "register" && <label>Display name<input name="displayName" value={form.displayName} onChange={updateField} placeholder="How should people see you?" maxLength="40" autoComplete="name" /></label>}
              {mode === "register" && <label>Username<input name="username" value={form.username} onChange={updateField} placeholder="Choose a username" minLength="3" maxLength="24" required autoComplete="username" /></label>}
              <label>Email address<input name="email" type="email" value={form.email} onChange={updateField} placeholder="you@example.com" required autoComplete="email" /></label>
              <label>Password<input name="password" type="password" value={form.password} onChange={updateField} placeholder="At least 8 characters" minLength="8" required autoComplete={mode === "register" ? "new-password" : "current-password"} /></label>
              {message && <p className="form-message" role="alert">{message}</p>}
              <button className="primary-button" type="submit" disabled={loading}>{loading ? "Please wait…" : mode === "register" ? "Create your account" : "Log in to Wazzupp"}</button>
            </form>
            {mode === "login" && <button className="text-button forgot-link" type="button" onClick={() => { setForgotEmail(form.email); setAuthView("forgot"); setMessage(""); }}>Forgot password?</button>}
            <p className="secure-note">Protected sign-in · Your password is never displayed</p>
          </>
        )}
      </section>
    </main>
  );
}
