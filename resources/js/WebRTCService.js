export default class WebRTCService {
    constructor(onSignal, onRemoteStream, onConnectionChange) {
        this.onSignal = onSignal;
        this.onRemoteStream = onRemoteStream;
        this.onConnectionChange = onConnectionChange;
        this.peerConnection = null;
        this.localStream = null;
        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        };
        this.isNegotiating = false;
    }

    async setupLocalMedia(constraints = { video: true, audio: true }) {
        try {
            if (this.localStream) return this.localStream;
            this.localStream = await navigator.mediaDevices.getUserMedia(constraints);
            return this.localStream;
        } catch (err) {
            console.error("Hardware access denied:", err);
            throw err;
        }
    }

    createPeerConnection(targetUserId) {
        if (this.peerConnection) {
            this.peerConnection.close();
        }

        this.peerConnection = new RTCPeerConnection(this.config);

        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                this.peerConnection.addTrack(track, this.localStream);
            });
        }

        this.peerConnection.ontrack = (event) => {
            if (this.onRemoteStream) this.onRemoteStream(event.streams[0]);
        };

        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.onSignal({
                    type: 'ice-candidate',
                    candidate: event.candidate,
                    targetUserId
                });
            }
        };

        this.peerConnection.onconnectionstatechange = () => {
            if (this.onConnectionChange) {
                this.onConnectionChange(this.peerConnection.connectionState);
            }
        };
    }

    async makeOffer(targetUserId) {
        if (this.isNegotiating) return;
        this.isNegotiating = true;
        try {
            this.createPeerConnection(targetUserId);
            await this.peerConnection.setLocalDescription();
            
            this.onSignal({
                type: 'webrtc-offer',
                sdp: this.peerConnection.localDescription,
                targetUserId
            });
        } catch (err) {
            console.error("Error creating offer:", err);
        } finally {
            this.isNegotiating = false;
        }
    }

    _ensureSessionDescription(desc, defaultType) {
        if (!desc) return null;
        
        // Handle cases where desc might be a string (raw SDP) or an object
        const init = {
            type: desc.type || defaultType,
            sdp: desc.sdp || (typeof desc === 'string' ? desc : null)
        };

        if (!init.sdp) return null;

        // WebRTC strictly requires CRLF (\r\n) line endings. 
        // We normalize all line endings and ensure the string ends with one 
        // to prevent parsing errors on some browsers.
        init.sdp = init.sdp.replace(/\r?\n/g, '\r\n').trim() + '\r\n';
        
        return new RTCSessionDescription(init);
    }

    async handleOffer(offerSdp, senderId, constraints) {
        if (this.isNegotiating) return;
        this.isNegotiating = true;

        try {
            await this.setupLocalMedia(constraints);
            this.createPeerConnection(senderId);
            
            const description = this._ensureSessionDescription(offerSdp, 'offer');
            await this.peerConnection.setRemoteDescription(description);
            
            await this.peerConnection.setLocalDescription();

            this.onSignal({
                type: 'webrtc-answer',
                sdp: this.peerConnection.localDescription,
                targetUserId: senderId
            });
        } catch (err) {
            console.error("Error handling offer:", err);
            this.hangup();
        } finally {
            this.isNegotiating = false;
        }
    }

    async handleAnswer(answerSdp) {
        if (this.peerConnection && this.peerConnection.signalingState === 'have-local-offer') {
            const description = this._ensureSessionDescription(answerSdp, 'answer');
            await this.peerConnection.setRemoteDescription(description);
        }
    }

    async addIceCandidate(candidate) {
        if (this.peerConnection && this.peerConnection.remoteDescription && candidate) {
            try {
                await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (e) {
                console.error("Error adding ICE candidate:", e);
            }
        }
    }

    toggleAudio(muted) {
        if (this.localStream) {
            const audioTrack = this.localStream.getAudioTracks()[0];
            if (audioTrack) audioTrack.enabled = !muted;
        }
    }

    toggleVideo(hidden) {
        if (this.localStream) {
            const videoTrack = this.localStream.getVideoTracks()[0];
            if (videoTrack) videoTrack.enabled = !hidden;
        }
    }

    hangup() {
        this.isNegotiating = false;
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => track.stop());
            this.localStream = null;
        }
        if (this.peerConnection) {
            this.peerConnection.close();
            this.peerConnection = null;
        }
    }
}