import './bootstrap';
import Alpine from 'alpinejs';
import WebRTCService from './WebRTCService';

window.Alpine = Alpine;
Alpine.start();

document.addEventListener('DOMContentLoaded', () => {
    const chatBox = document.getElementById('chat-box');
    const messageInput = document.getElementById('message-input');
    const chatSubtext = document.getElementById('chat-status-subtext');
    const videoActionsWrapper = document.getElementById('video-actions-wrapper');

    // Native HTML5 UI Element Pointers
    const localVideo = document.getElementById('local-video');
    const remoteVideo = document.getElementById('remote-video');
    const remotePlaceholder = document.getElementById('remote-placeholder');

    // Layout Modals Framework Nodes
    const videoCallOverlay = document.getElementById('video-call-overlay');
    const callStatusBanner = document.getElementById('call-status-banner');
    const incomingCallModal = document.getElementById('incoming-call-modal');
    const callerNameEl = document.getElementById('caller-name');
    const callerAvatarEl = document.getElementById('caller-avatar');
    const toggleMuteBtn = document.getElementById('toggle-mute-btn');

    let currentReceiverId = null;
    let currentChannelName = null;
    let typingTimeout;
    const authUserId = parseInt(window.userId);

    if (isNaN(authUserId)) {
        console.error("Critical: Authenticated User ID is missing from window.userId configuration.");
    }

    // Shared helper to get the consistent chat channel name for two users
    const getChatChannelName = (targetId) => {
        const sortedIds = [authUserId, parseInt(targetId)].sort((a, b) => a - b);
        return `chat.${sortedIds[0]}.${sortedIds[1]}`;
    };

    // Initialize WebRTC Service
    const webrtc = new WebRTCService(
        (signal) => {
            axios.post('/api/webrtc/signal', {
                ...signal,
                to: signal.targetUserId,
                senderId: authUserId,
                callType: activeCallSession?.callType
            }, { 
                retry: true, 
                retryCount: 5, 
                retryDelay: 500 
            }).catch(err => {
                console.error("Signaling failure after retries:", err);
                if (callStatusBanner) callStatusBanner.innerText = "Network instability detected. Signals may be delayed.";
            });
        },
        (stream) => {
            if (remoteVideo) {
                remoteVideo.srcObject = stream;
                
                const hasVideo = stream.getVideoTracks().length > 0;
                if (hasVideo && activeCallSession?.callType !== 'voice') {
                    if (remotePlaceholder) remotePlaceholder.classList.add('hidden');
                    remoteVideo.style.display = 'block';
                } else {
                    remoteVideo.style.display = 'none';
                    if (remotePlaceholder) remotePlaceholder.classList.remove('hidden');
                }
            }
        },
        (state) => {
            if (state === 'failed') {
                alert("Call connection failed. Please check your internet stability and try again.");
                window.cleanupCallUI();
            } else if (state === 'disconnected') {
                window.cleanupCallUI();
            }
        }
    );

    // Helper to start media
    async function startMedia(constraints) {
        const stream = await webrtc.setupLocalMedia(constraints);
        if (localVideo) {
            localVideo.srcObject = stream;
            localVideo.style.display = constraints.video ? 'block' : 'none';
        }
        return stream;
    }

    let activeCallSession = null; 
    let isMuted = false;

    // Core signaling handler logic
    async function handleIncomingSignal(data) {
        // Normalize properties for robustness (handling 'from' vs 'senderId' and standard WebRTC types)
        if (data.from && !data.senderId) data.senderId = data.from;
        if (data.fromName && !data.senderName) data.senderName = data.fromName;
        if (data.type === 'offer') data.type = 'webrtc-offer';
        if (data.type === 'answer') data.type = 'webrtc-answer';
        if (data.type === 'candidate') data.type = 'ice-candidate';

        console.log("Processing Signal:", data.type, "from:", data.senderName || data.senderId);
        
        switch(data.type) {
            case 'incoming-request':
                if (!activeCallSession && !webrtc.peerConnection) {
                    console.log("Incoming call request received from:", data.senderName);
                    activeCallSession = data;
                    const name = data.senderName || (data.senderId ? `User #${data.senderId}` : 'Unknown User');
                    if (callerNameEl) callerNameEl.innerText = `${name} (${data.callType || 'video'} call)`;
                    if (callerAvatarEl) callerAvatarEl.innerText = name.substring(0, 2).toUpperCase();
                    if (incomingCallModal) {
                        incomingCallModal.classList.remove('hidden');
                    }
                } else if (data.senderId !== authUserId) {
                    axios.post('/api/webrtc/signal', {
                        type: 'system-busy',
                        to: data.senderId,
                        senderId: authUserId
                    }).catch(err => console.error("Failed to send busy signal:", err));
                }
                break;

            case 'webrtc-offer':
                activeCallSession = data;
                // Ensure UI is shown if the handshake starts with an offer instead of a request
                const nameOffer = data.senderName || (data.senderId ? `User #${data.senderId}` : 'Unknown User');
                if (callerNameEl) callerNameEl.innerText = `${nameOffer} (${data.callType || 'video'} call)`;
                if (callerAvatarEl) callerAvatarEl.innerText = nameOffer.substring(0, 2).toUpperCase();
                if (incomingCallModal) {
                    incomingCallModal.classList.remove('hidden');
                }

                const constraints = { 
                    video: data.callType !== 'voice', 
                    audio: true 
                };
                await webrtc.handleOffer(data.sdp, data.senderId, constraints);
                if (callStatusBanner) callStatusBanner.innerText = "Call Active";
                break;

            case 'webrtc-answer':
                await webrtc.handleAnswer(data.sdp);
                if (callStatusBanner) callStatusBanner.innerText = "Call Active";
                break;

            case 'ice-candidate':
                await webrtc.addIceCandidate(data.candidate);
                break;

            case 'system-busy':
                alert("User is currently on another call.");
                window.cleanupCallUI();
                break;

            case 'call-declined':
                alert("Call was declined.");
                window.cleanupCallUI();
                break;

            case 'call-ended':
                window.cleanupCallUI();
                break;
        }
    }

    // =========================================================================
    // GLOBAL PRIVATE SUBSCRIPTION (Keep for server events if needed)
    // =========================================================================
    window.Echo.private(`user.${authUserId}`)
        .on('pusher:subscription_error', (status) => {
            console.error(`Authorization failure for user.${authUserId}:`, status);
        })
        .listen('.webrtc-signal', (payload) => {
            handleIncomingSignal(payload.data || payload);
        });

    // =========================================================================
    // CHAT CHANNELS SELECTION PANEL
    // =========================================================================
    window.selectUser = function(id, name) {
        currentReceiverId = parseInt(id);
        
        window.dispatchEvent(new CustomEvent('open-chat'));
        if (videoActionsWrapper) videoActionsWrapper.classList.remove('hidden');

        document.querySelectorAll('.user-chat-row').forEach(row => row.classList.remove('bg-blue-50'));
        const activeRow = document.getElementById(`user-row-${id}`);
        if (activeRow) activeRow.classList.add('bg-blue-50');

        document.getElementById('active-user-name').innerText = name;
        document.getElementById('active-user-avatar').innerText = name.substring(0, 2).toUpperCase();
        chatBox.innerHTML = '';

        if (chatSubtext) {
            chatSubtext.innerHTML = `<span class="inline-block w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping mr-1"></span> online sync active`;
        }

        const badge = document.getElementById(`badge-${id}`);
        if (badge) {
            badge.innerText = '0';
            badge.classList.add('hidden');
        }

        fetch(`/messages/${id}/read`, {
            method: 'POST',
            headers: {
                'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]').getAttribute('content'),
                'Content-Type': 'application/json'
            }
        }).catch(err => console.error('Error handling read metadata:', err));

        // Safely detach from active conversation contexts before setting up new paths
        if (currentChannelName) {
            window.Echo.leave(currentChannelName);
        }

        const sortedIds = [authUserId, currentReceiverId].sort((a, b) => a - b);
        currentChannelName = `chat.${sortedIds[0]}.${sortedIds[1]}`;

        fetch(`/messages/${id}`)
            .then(res => res.json())
            .then(messages => {
                messages.forEach(msg => appendMessage(msg));
                scrollToBottom();
            });

        // Initialize Dynamic Typing Whispers on the room channel interface
        window.Echo.private(currentChannelName)
            .listenForWhisper('typing', (e) => {
                if (chatSubtext) {
                    chatSubtext.innerHTML = e.typing 
                        ? `<span class="inline-block w-1.5 h-1.5 bg-orange-500 rounded-full animate-ping mr-1"></span> ${name} is typing...` 
                        : `<span class="inline-block w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping mr-1"></span> online sync active`;
                }
            });
    };

    // =========================================================================
    // REAL-TIME CORE MESSAGE LISTENER & SIDEBAR ARCHITECTURE
    // =========================================================================
    document.querySelectorAll('.user-chat-row').forEach(row => {
        const targetUserId = parseInt(row.id.replace('user-row-', ''));
        const sortedIds = [authUserId, targetUserId].sort((a, b) => a - b);
        const channelName = `chat.${sortedIds[0]}.${sortedIds[1]}`;

        window.Echo.private(channelName)
            .listen('MessageSent', (e) => {
                // ... existing message preview logic ...
                console.log("Real-time Message Event Processed:", e);
                const senderId = parseInt(e.user_id || (e.user ? e.user.id : null));

                // Update text preview elements in the dashboard sidebar layout
                const previewEl = document.getElementById(`preview-${targetUserId}`);
                const timeEl = document.getElementById(`time-${targetUserId}`);
                if (previewEl) previewEl.innerText = e.text;
                if (timeEl) {
                    const now = new Date();
                    timeEl.innerText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                }

                // Append the incoming message block dynamically
                if (currentReceiverId === targetUserId) {
                    if (senderId !== authUserId) {
                        appendMessage(e);
                        scrollToBottom();
                    }
                } else if (senderId !== authUserId) {
                    // Update fallback notification numbers for inactive tabs
                    const badge = document.getElementById(`badge-${targetUserId}`);
                    if (badge) {
                        let currentCount = parseInt(badge.innerText) || 0;
                        currentCount++;
                        badge.innerText = currentCount;
                        badge.classList.remove('hidden');
                    }
                }
            });
    });

    // =========================================================================
    // OUTBOUND HANDSHAKE ACTIONS ENGINE
    // =========================================================================
    async function startCallSequence(isVoice = false) {
        if (!currentReceiverId) return;
        const currentUserName = document.getElementById('active-user-name').innerText;
        
        const constraints = { video: !isVoice, audio: true };
        try {
            await startMedia(constraints);
        } catch (err) {
            alert(`Could not access ${isVoice ? 'microphone' : 'camera/microphone'} hardware properties.`);
            return;
        }

        activeCallSession = {
            type: 'incoming-request',
            senderId: authUserId,
            senderName: window.authUserName || `User #${authUserId}`,
            callType: isVoice ? 'voice' : 'video'
        };

        if (videoCallOverlay) videoCallOverlay.classList.remove('hidden');
        if (callStatusBanner) callStatusBanner.innerText = `${isVoice ? 'Voice' : 'Video'} calling ${currentUserName}...`;

        axios.post('/api/webrtc/signal', {
            ...activeCallSession,
            to: currentReceiverId
        }, { 
            retry: true, 
            retryCount: 3 
        }).catch(err => {
            console.error("Call initiation failed after retries:", err);
            alert("Unable to reach the server to start the call. Please check your connection.");
            window.cleanupCallUI();
        });
    }

    window.initiateVideoCall = () => startCallSequence(false);
    window.initiateVoiceCall = () => startCallSequence(true);

    window.acceptIncomingCall = async function() {
        if (!activeCallSession) {
            console.error("Accept failed: No active call session found.");
            return;
        }
        
        if (incomingCallModal) incomingCallModal.classList.add('hidden');
        if (videoCallOverlay) videoCallOverlay.classList.remove('hidden');
        if (callStatusBanner) callStatusBanner.innerText = "Accessing hardware...";

        try {
            await startMedia({ video: activeCallSession.callType !== 'voice', audio: true });
        } catch (err) {
            window.declineIncomingCall();
            return;
        }

        if (callStatusBanner) callStatusBanner.innerText = "Connecting secure peer pipelines...";
        const originalCallerId = activeCallSession.senderId;
        
        await webrtc.makeOffer(originalCallerId);
    };

    window.declineIncomingCall = function() {
        if (!activeCallSession) return;
        if (incomingCallModal) incomingCallModal.classList.add('hidden');
        
        axios.post('/api/webrtc/signal', {
            type: 'call-declined',
            to: activeCallSession.senderId,
            senderId: authUserId
        }).catch(err => {
            console.error("Decline failure:", err);
            // Silent failure is often better for a decline action
        });
        activeCallSession = null;
    };

    window.toggleMuteAudio = function() {
        if (webrtc.localStream) {
            isMuted = !isMuted;
            webrtc.toggleAudio(isMuted);
            toggleMuteBtn.innerText = isMuted ? "Unmute Mic" : "Mute Mic";
            toggleMuteBtn.className = isMuted 
                ? "p-4 bg-red-600 text-white rounded-full hover:bg-red-500 transition-all duration-200 font-medium text-sm px-6"
                : "p-4 bg-white/10 text-white rounded-full hover:bg-white/20 border border-white/10 transition-all duration-200 font-medium text-sm px-6";
        }
    };

    window.toggleCamera = function() {
        if (webrtc.localStream && activeCallSession?.callType !== 'voice') {
            const videoTrack = webrtc.localStream.getVideoTracks()[0];
            if (!videoTrack) return;
            
            const isCameraOff = videoTrack.enabled; 
            webrtc.toggleVideo(isCameraOff);
            
            const toggleCameraBtn = document.getElementById('toggle-camera-btn');
            if (toggleCameraBtn) {
                toggleCameraBtn.innerText = isCameraOff ? "Turn Camera On" : "Turn Camera Off";
            }
            
            if (localVideo) {
                localVideo.style.display = isCameraOff ? 'none' : 'block';
            }
        }
    };

    window.endCurrentCall = function() {
        if (activeCallSession) {
            const targetId = (activeCallSession.senderId === authUserId) ? currentReceiverId : activeCallSession.senderId;
            if (targetId) {
                axios.post('/api/webrtc/signal', {
                    type: 'call-ended',
                    to: targetId,
                    senderId: authUserId
                }).catch(err => {
                    console.error("Hangup signal failure:", err);
                    alert("Could not notify the other user that the call ended due to network issues.");
                });
            }
        }
        window.cleanupCallUI();
    };

    window.cleanupCallUI = function() {
        webrtc.hangup();
        
        if (localVideo) localVideo.srcObject = null;
        if (remoteVideo) remoteVideo.srcObject = null;
        if (localVideo) localVideo.style.display = 'none';
        if (remoteVideo) remoteVideo.style.display = 'none';

        activeCallSession = null;
        isMuted = false;

        if (videoCallOverlay) videoCallOverlay.classList.add('hidden');
        if (incomingCallModal) incomingCallModal.classList.add('hidden');
        if (remotePlaceholder) remotePlaceholder.classList.remove('hidden');

        if (toggleMuteBtn) {
            toggleMuteBtn.innerText = "Mute Mic";
            toggleMuteBtn.className = "p-4 bg-white/10 text-white rounded-full hover:bg-white/20 border border-white/10 transition-all duration-200 font-medium text-sm px-6";
        }
    };

    // =========================================================================
    // TEXT MESSAGING INTERACTION MANAGEMENT
    // =========================================================================
    messageInput.addEventListener('input', () => {
        if (!currentChannelName) return;
        window.Echo.private(currentChannelName).whisper('typing', { typing: true });
        clearTimeout(typingTimeout);
        typingTimeout = setTimeout(() => {
            window.Echo.private(currentChannelName).whisper('typing', { typing: false });
        }, 1500);
    });

    function appendMessage(msg) {
        if (!chatBox) return;
        const senderId = parseInt(msg.user_id || (msg.user ? msg.user.id : null));
        const isMe = senderId === authUserId;
        
        const messageDomId = `msg-node-${msg.id || Math.random().toString(36).substr(2, 9)}`;
        if (document.getElementById(messageDomId)) return;

        const wrapper = document.createElement('div');
        wrapper.id = messageDomId;
        wrapper.className = isMe ? 'flex justify-end w-full my-1' : 'flex justify-start w-full my-1';

        const bubble = document.createElement('div');
        bubble.className = isMe 
            ? 'max-w-md rounded-2xl px-4 py-2 bg-[#d9fdd3] text-gray-900 shadow-sm text-sm rounded-tr-none flex flex-col items-end border border-[#c3ebbd]'
            : 'max-w-md rounded-2xl px-4 py-2 bg-white text-gray-900 shadow-sm text-sm rounded-tl-none flex flex-col items-start border border-gray-200/80';

        const textParagraph = document.createElement('p');
        textParagraph.className = "break-words text-gray-800 w-full leading-relaxed pr-2 text-left";
        textParagraph.innerText = msg.text; 
        bubble.appendChild(textParagraph);

        const detailsContainer = document.createElement('div');
        detailsContainer.className = "flex items-center justify-end w-full mt-1 gap-0.5 select-none opacity-60";

        const timeString = msg.created_at 
            ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        detailsContainer.innerHTML = `
            <span class="text-[9px] font-medium text-gray-500">${timeString}</span>
            ${isMe ? `<span class="text-[10px] text-emerald-600 font-bold ml-1 select-none">✓✓</span>` : ''}
        `;

        bubble.appendChild(detailsContainer);
        wrapper.appendChild(bubble);
        chatBox.appendChild(wrapper);
    }

    function scrollToBottom() { 
        if (chatBox) chatBox.scrollTop = chatBox.scrollHeight; 
    }

    if (messageInput) {
        messageInput.addEventListener('keydown', (e) => { 
            if (e.key === 'Enter') window.handleSend(); 
        });
    }

    window.handleSend = function() {
        const text = messageInput.value.trim();
        if (!text || !currentReceiverId) return;
        messageInput.value = '';
        window.Echo.private(currentChannelName).whisper('typing', { typing: false });

        // Optimistic instantaneous append metrics
        appendMessage({
            id: null,
            text: text,
            user_id: authUserId,
            created_at: new Date().toISOString()
        });
        scrollToBottom();

        fetch('/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]').getAttribute('content')
            },
            body: JSON.stringify({ receiver_id: currentReceiverId, text: text })
        })
        .then(res => {``
            if(!res.ok) throw new Error("Network syncing execution error.");
            return res.json();
        })
        .catch(err => console.error("Message delivery failed:", err));
    };
});