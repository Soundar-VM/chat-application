<script>
    window.userId = @json(auth()->id());
    window.authUserName = @json(auth()->user()->name);

    document.addEventListener('alpine:init', () => {

        Alpine.data('chatApp', () => ({

            userId: window.userId,
            authUserName: window.authUserName,

            chatActive: false,
            activeUser: null,
            messages: [],

            audioDevices: [],
            selectedAudioOutput: 'default',

            peerConnection: null,
            localStream: null,

            isCallActive: false,
            pendingOffer: null,
            isMuted: false,
            currentCallPartnerId: null,

            configuration: {
                iceServers: [
                    { urls: 'stun:stun.l.google.com:19302' }
                ]
            },

            async init() {

                await this.refreshAudioDevices();

                this.setupSignalingListeners();
            },

            async selectUser(id, name) {
                this.activeUser = { id, name };
                this.chatActive = true;
                this.messages = [];

                document
                    .getElementById('video-actions-wrapper')
                    .classList.remove('hidden');

                // Load existing conversation history
                await this.fetchMessages(id);
                
                // Subscribe to the private chat channel
                this.subscribeToChat(id);
            },

            async fetchMessages(recipientId) {
                try {
                    const response = await axios.get(`/messages/${recipientId}`);
                    this.messages = response.data;
                    this.$nextTick(() => this.scrollToBottom());
                } catch (err) {
                    console.error('Failed to fetch messages:', err);
                }
            },

            subscribeToChat(recipientId) {
                // Create the unique channel name based on sorted IDs (matching your MessageSent event)
                const ids = [this.userId, recipientId].sort((a, b) => a - b);
                const channelName = `chat.${ids[0]}.${ids[1]}`;

                // Leave previous chat channel if necessary to avoid duplicate listeners
                // window.Echo.leave(channelName); 

                window.Echo.private(channelName)
                    .listen('MessageSent', (e) => {
                        this.messages.push(e);
                        this.$nextTick(() => this.scrollToBottom());
                    });
            },

            scrollToBottom() {
                const chatBox = document.getElementById('chat-box');
                if (chatBox) {
                    chatBox.scrollTop = chatBox.scrollHeight;
                }
            },

            async refreshAudioDevices() {

                try {

                    const devices =
                        await navigator.mediaDevices.enumerateDevices();

                    this.audioDevices = devices.filter(
                        device => device.kind === 'audiooutput'
                    );

                } catch (err) {

                    console.error(err);
                }
            },

            setupSignalingListeners() {

                if (!window.Echo) {
                    console.error('Laravel Echo not loaded');
                    return;
                }

                window.Echo.private(`user.${this.userId}`)
                    .listen('.webrtc-signal', async (data) => {
                        // 1. Handle potential JSON stringification if the driver double-encoded
                        let signal = data.data || data;
                        if (typeof signal === 'string') {
                            try {
                                signal = JSON.parse(signal);
                            } catch (e) {
                                console.error("Failed to parse signal string:", e);
                                return;
                            }
                        }

                        // 2. Normalize property naming
                        const senderId = signal.senderId || signal.from;
                        const senderName = signal.senderName || signal.fromName;
                        const type = signal.type === 'offer' ? 'webrtc-offer' : 
                                     (signal.type === 'answer' ? 'webrtc-answer' : 
                                     (signal.type === 'candidate' ? 'ice-candidate' : signal.type));

                        if (type === 'incoming-request' || type === 'webrtc-offer') {
                            this.pendingOffer = { ...signal, senderId, senderName, type };
                            await this.handleIncomingOffer(this.pendingOffer);
                        } else if (type === 'webrtc-answer') {
                            if (this.peerConnection) {
                                const description = this.ensureValidSdp(signal.sdp);
                                await this.peerConnection.setRemoteDescription(description);
                            }
                        } else if (type === 'ice-candidate') {
                            if (this.peerConnection && signal.candidate) {
                                await this.peerConnection.addIceCandidate(
                                    new RTCIceCandidate(signal.candidate)
                                );
                            }
                        } else if (type === 'call-ended') {
                            this.endCurrentCall(false);
                        } else if (type === 'call-declined') {
                            alert("Call declined");
                            this.endCurrentCall(false);
                        }
                    });
            },

            async handleStartCall(type, targetUser) {

                if (!targetUser) return;

                this.isCallActive = true;

                document
                    .getElementById('video-call-overlay')
                    .classList.remove('hidden');

                try {

                    this.localStream =
                        await navigator.mediaDevices.getUserMedia({
                            video: type === 'video',
                            audio: true
                        });

                    document.getElementById('local-video').srcObject =
                        this.localStream;

                    this.setupPeerConnection(targetUser.id);
                    this.currentCallPartnerId = targetUser.id;

                    const offer =
                        await this.peerConnection.createOffer();

                    await this.peerConnection.setLocalDescription(offer);

                    try {
                        await this.sendSignal({
                            type: 'offer',
                            to: targetUser.id,
                            sdp: offer,
                            callType: type
                        });
                    } catch (signalErr) {
                        throw new Error('Signaling failed: ' + (signalErr.message || 'Server unreachable'));
                    }

                } catch (err) {

                    console.error(err);
                    this.handleMediaError(err);
                    
                    // Clean up resources without hiding the overlay so the error banner stays visible
                    if (this.localStream) this.localStream.getTracks().forEach(track => track.stop());
                    this.isCallActive = false;
                }
            },

            setupPeerConnection(targetUserId) {

                this.peerConnection =
                    new RTCPeerConnection(this.configuration);

                this.localStream.getTracks().forEach(track => {

                    this.peerConnection.addTrack(
                        track,
                        this.localStream
                    );
                });

                this.peerConnection.ontrack = (event) => {

                    const remoteVideo =
                        document.getElementById('remote-video');

                    remoteVideo.srcObject = event.streams[0];

                    document
                        .getElementById('remote-placeholder')
                        .classList.add('hidden');

                    document.getElementById(
                        'call-status-banner'
                    ).innerText = 'Call Connected';
                };

                this.peerConnection.onicecandidate = (event) => {

                    if (event.candidate) {

                        this.sendSignal({
                            type: 'candidate',
                            to: targetUserId,
                            candidate: event.candidate
                        });
                    }
                };
            },

            async handleIncomingOffer(data) {
                // Normalize sender info for the ringing UI
                const senderId = data.senderId || data.from;
                const senderName = data.senderName || data.fromName || 'Unknown Caller';

                window.callerId = senderId;
                document.getElementById('caller-name').innerText = senderName;

                document
                    .getElementById('incoming-call-modal')
                    .classList.remove('hidden');
            },

            async acceptIncomingCall() {
                if (!this.pendingOffer) {
                    console.error("Accept failed: No pending call data found.");
                    return;
                }

                document
                    .getElementById('incoming-call-modal')
                    .classList.add('hidden');

                this.isCallActive = true;

                document
                    .getElementById('video-call-overlay')
                    .classList.remove('hidden');

                try {

                    this.localStream =
                        await navigator.mediaDevices.getUserMedia({
                            video: this.pendingOffer?.callType === 'video',
                            audio: true
                        });

                    document.getElementById('local-video').srcObject =
                        this.localStream;

                    const targetId = this.pendingOffer.senderId || window.callerId;
                    this.setupPeerConnection(targetId);
                    this.currentCallPartnerId = targetId;

                    if (this.pendingOffer.sdp) {
                        // Scenario A: Caller sent an Offer immediately (Handshake follows Ringing)
                        const description = this.ensureValidSdp(this.pendingOffer.sdp);
                        await this.peerConnection.setRemoteDescription(description);

                        const answer = await this.peerConnection.createAnswer();
                        await this.peerConnection.setLocalDescription(answer);

                        await this.sendSignal({
                            type: 'answer',
                            to: targetId,
                            sdp: answer
                        });
                    } else {
                        // Scenario B: WhatsApp-style, receiver accepts first, then initiates handshake
                        const offer = await this.peerConnection.createOffer();
                        await this.peerConnection.setLocalDescription(offer);
                        await this.sendSignal({
                            type: 'offer',
                            to: targetId,
                            sdp: offer,
                            callType: this.pendingOffer.callType
                        });
                    }

                    this.pendingOffer = null;

                } catch (err) {

                    console.error(err);

                    this.handleMediaError(err);
                }
            },

            declineIncomingCall() {

                const targetId = this.pendingOffer?.senderId || window.callerId;
                if (targetId) {
                    this.sendSignal({
                        type: 'call-declined',
                        to: targetId
                    });
                }

                document
                    .getElementById('incoming-call-modal')
                    .classList.add('hidden');

                this.pendingOffer = null;
            },

            async sendSignal(payload) {

                await axios.post('/webrtc/signal', {
                    ...payload,
                    from: this.userId,
                    fromName: this.authUserName
                });
            },

            ensureValidSdp(sdpInit) {
                if (!sdpInit || !sdpInit.sdp) return sdpInit;
                
                let sdpString = String(sdpInit.sdp);
                
                // Remove null bytes and non-printable characters that can be injected by some drivers
                sdpString = sdpString.replace(/\0/g, '');

                // Normalize all line endings to CRLF (\r\n)
                // First, convert literal "\\r\\n" strings back to actual newlines if they were escaped
                // Then, convert all variations (\r\n, \r, \n) to \n, and finally all \n to \r\n
                sdpString = sdpString
                    .replace(/\\r\\n/g, '\n')
                    .replace(/\r\n/g, '\n')
                    .replace(/\r/g, '\n')
                    .split('\n')
                    .map(line => line.trim()) // Clean trailing/leading spaces from every line
                    .filter(line => line.length > 0) // Remove empty lines
                    .join('\r\n');

                // Crucial: WebRTC SDP must end with a CRLF
                sdpString += '\r\n';

                return new RTCSessionDescription({
                    type: sdpInit.type,
                    sdp: sdpString
                });
            },

            handleMediaError(err) {
                console.error('Detailed Error:', err);

                let message = err.message || 'An unexpected error occurred';

                // Handle common browser Media errors
                if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                    message = 'Media access failed: Microphone/Camera permission denied.';
                } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                    message = 'Media access failed: No microphone or camera device was found.';
                } else if (!window.isSecureContext) {
                    message = 'WebRTC Error: Secure connection (HTTPS) is required. Use localhost for testing.';
                }

                // Distinguish between signaling (network) and media (hardware)
                if (message.includes('Signaling failed') || message.includes('Network Error')) {
                    message = 'Connection Error: Could not reach the signaling server. Check if your Laravel server is running.';
                }

                const banner = document.getElementById('call-status-banner');
                if (banner) {
                    banner.innerText = message;
                    banner.classList.remove('text-white');
                    banner.classList.add('text-red-500', 'font-bold');
                }
            },

            async endCurrentCall(notifyPartner = true) {

                if (notifyPartner === true && this.currentCallPartnerId) {
                    await this.sendSignal({
                        type: 'call-ended',
                        to: this.currentCallPartnerId
                    });
                }

                this.currentCallPartnerId = null;

                if (this.localStream) {
                    this.localStream.getTracks().forEach(track => {
                        track.stop();
                    });

                    this.localStream = null;
                }

                if (this.peerConnection) {

                    this.peerConnection.close();

                    this.peerConnection = null;
                }

                this.isCallActive = false;

                document
                    .getElementById('video-call-overlay')
                    .classList.add('hidden');

                document
                    .getElementById('remote-placeholder')
                    .classList.remove('hidden');

                document.getElementById(
                    'call-status-banner'
                ).innerText = 'Establishing Peer Handshake...';
            },

            toggleMuteAudio() {

                if (!this.localStream) return;

                const audioTrack =
                    this.localStream.getAudioTracks()[0];

                this.isMuted = !this.isMuted;

                audioTrack.enabled = !this.isMuted;
            },

            async switchAudioOutput() {

                const remoteVideo =
                    document.getElementById('remote-video');

                if (
                    remoteVideo &&
                    typeof remoteVideo.setSinkId !== 'undefined'
                ) {

                    try {

                        await remoteVideo.setSinkId(
                            this.selectedAudioOutput
                        );

                    } catch (err) {

                        console.error(err);
                    }
                }
            },

            async handleSend() {
                const input =
                    document.getElementById('message-input');
                const text = input.value.trim();

                if (!text || !this.activeUser) return;

                try {
                    await axios.post('/messages', {
                        receiver_id: this.activeUser.id,
                        text: text
                    });
                } catch (err) {
                    console.error('Failed to send message:', err);
                }
                input.value = '';
            },

            initiateVideoCall() {
                this.handleStartCall(
                    'video',
                    this.activeUser
                );
            },

            initiateVoiceCall() {
                this.handleStartCall(
                    'voice',
                    this.activeUser
                );
            }

        }));
    });
</script>

<x-app-layout>

<div
    x-data="chatApp"
    x-init="init()"
    class="py-6 h-[calc(100vh-64px)] bg-gray-100 relative"
>

    <div class="max-w-7xl mx-auto h-full sm:px-6 lg:px-8">

        <div class="bg-white rounded-2xl shadow-xl h-full flex overflow-hidden">

            <!-- SIDEBAR -->

            <div class="w-1/3 border-r bg-white flex flex-col">

                <div class="p-4 border-b bg-gray-50">
                    <h2 class="font-bold text-xl">Chats</h2>
                </div>

                <div class="flex-1 overflow-y-auto">

                    @foreach($users as $user)

                    <div
                        @click="selectUser({{ $user->id }}, @js($user->name))"
                        class="p-4 hover:bg-gray-100 cursor-pointer border-b flex items-center gap-3"
                    >

                        <div class="w-12 h-12 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold">
                            {{ strtoupper(substr($user->name,0,2)) }}
                        </div>

                        <div class="flex-1">

                            <h3 class="font-semibold text-sm">
                                {{ $user->name }}
                            </h3>

                            <p class="text-xs text-gray-500">
                                {{ $user->last_message?->text ?? 'No messages yet' }}
                            </p>

                        </div>

                    </div>

                    @endforeach

                </div>

            </div>

            <!-- CHAT AREA -->

            <div class="w-2/3 flex flex-col relative bg-[#efeae2]">

                <!-- HEADER -->

                <div
                    class="p-4 border-b bg-white flex items-center justify-between"
                >

                    <div class="flex items-center gap-3">

                        <div
                            class="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold"
                            x-text="activeUser ? activeUser.name.substring(0,2).toUpperCase() : '--'"
                        ></div>

                        <div>

                            <h2
                                class="font-semibold"
                                x-text="activeUser ? activeUser.name : 'Select User'"
                            ></h2>

                            <p class="text-xs text-emerald-600">
                                Online
                            </p>

                        </div>

                    </div>

                    <div
                        id="video-actions-wrapper"
                        class="hidden flex items-center gap-2"
                    >

                        <button
                            @click="initiateVoiceCall()"
                            class="p-3 rounded-lg bg-gray-100 hover:bg-gray-200"
                        >
                            📞
                        </button>

                        <button
                            @click="initiateVideoCall()"
                            class="p-3 rounded-lg bg-gray-100 hover:bg-gray-200"
                        >
                            🎥
                        </button>

                    </div>

                </div>

                <!-- CHAT BODY -->

                <div id="chat-box" class="flex-1 overflow-y-auto p-6 space-y-4">
                    <template x-for="message in messages" :key="message.id">
                        <div :class="message.user.id === userId ? 'flex justify-end' : 'flex justify-start'">
                            <div :class="message.user.id === userId 
                                ? 'bg-emerald-600 text-white rounded-l-lg rounded-tr-lg shadow-sm' 
                                : 'bg-white text-gray-800 rounded-r-lg rounded-tl-lg shadow-sm'"
                                 class="max-w-[70%] p-3"
                            >
                                <p class="text-xs font-bold mb-1" 
                                   x-text="message.user.id === userId ? 'You' : message.user.name">
                                </p>
                                <p class="text-sm" x-text="message.text"></p>
                            </div>
                        </div>
                    </template>
                </div>

                <!-- MESSAGE BOX -->

                <div class="p-4 bg-white border-t flex gap-2">

                    <input
                        type="text"
                        id="message-input"
                        @keyup.enter="handleSend()"
                        placeholder="Type message..."
                        class="flex-1 border rounded-xl px-4 py-3"
                    >

                    <button
                        @click="handleSend()"
                        class="bg-emerald-600 text-white px-5 rounded-xl"
                    >
                        Send
                    </button>

                </div>

            </div>

        </div>

    </div>

    <!-- VIDEO CALL OVERLAY -->

    <div
        id="video-call-overlay"
        class="fixed inset-0 bg-black/90 hidden z-50 flex flex-col items-center justify-center"
    >

        <div
            id="call-status-banner"
            class="text-white mb-4"
        >
            Establishing Peer Handshake...
        </div>

        <div class="relative w-full max-w-5xl h-[70vh] bg-black rounded-2xl overflow-hidden">

            <video
                id="remote-video"
                autoplay
                playsinline
                class="w-full h-full object-cover"
            ></video>

            <div
                id="remote-placeholder"
                class="absolute inset-0 flex items-center justify-center text-white"
            >
                Waiting for participant...
            </div>

            <div class="absolute bottom-5 right-5 w-48 h-36 rounded-xl overflow-hidden border-2 border-emerald-500">

                <video
                    id="local-video"
                    autoplay
                    muted
                    playsinline
                    class="w-full h-full object-cover"
                ></video>

            </div>

        </div>

        <div class="mt-6 flex items-center gap-4">

            <button
                @click="toggleMuteAudio()"
                class="bg-gray-800 text-white px-6 py-3 rounded-full"
                x-text="isMuted ? 'Unmute Mic' : 'Mute Mic'"
            ></button>

            <button
                @click="endCurrentCall()"
                class="bg-red-600 text-white px-8 py-3 rounded-full"
            >
                End Call
            </button>

        </div>

    </div>

    <!-- INCOMING CALL -->

    <div
        id="incoming-call-modal"
        class="fixed bottom-5 right-5 bg-white shadow-2xl rounded-2xl p-5 w-80 hidden z-50"
    >

        <h3
            id="caller-name"
            class="font-bold text-lg"
        >
            Incoming Call
        </h3>

        <p class="text-sm text-gray-500 mt-1">
            Someone is calling you...
        </p>

        <div class="flex gap-3 mt-5">

            <button
                @click="declineIncomingCall()"
                class="flex-1 bg-gray-200 py-3 rounded-xl"
            >
                Decline
            </button>

            <button
                @click="acceptIncomingCall()"
                class="flex-1 bg-emerald-600 text-white py-3 rounded-xl"
            >
                Accept
            </button>

        </div>

    </div>

</div>

<style>

[x-cloak] {
    display: none !important;
}

</style>

</x-app-layout>