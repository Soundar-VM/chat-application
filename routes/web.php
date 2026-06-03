<?php

use App\Http\Controllers\WebRTCSignalingController;
use App\Http\Controllers\MessageController;
use App\Http\Controllers\ProfileController;
use App\Models\User;
use App\Models\Message; 
use Illuminate\Support\Facades\Route;

// Guest Welcome Route
Route::get('/', function () {
    return view('welcome');
});

// Authenticated & Verified Route Group
Route::middleware(['auth', 'verified'])->group(function () {
    
    // Main Dashboard Router (Upgraded for WhatsApp Sidebar Meta Data)
    Route::get('/dashboard', function () {
        $myId = auth()->id();

        // Fetch all other users and calculate their last message and unread count
        $users = User::where('id', '!=', $myId)->get()->map(function($user) use ($myId) {
            
            // 1. Get the last message exchanged between me and this specific user
            $user->last_message = Message::where(function($q) use ($myId, $user) {
                    $q->where('user_id', $myId)->where('receiver_id', $user->id);
                })->orWhere(function($q) use ($myId, $user) {
                    $q->where('user_id', $user->id)->where('receiver_id', $myId);
                })
                ->latest()
                ->first();

            // 2. Count unread messages sent BY this specific user TO me
            $user->unread_count = Message::where('user_id', $user->id)
                ->where('receiver_id', $myId)
                ->where('is_read', false)
                ->count();

            return $user;
        });

        return view('dashboard', compact('users'));
    })->name('dashboard');

    // 1-on-1 Dynamic Peer Chat Endpoints
    Route::get('/messages/{receiverId}', [MessageController::class, 'index']);
    Route::post('/messages', [MessageController::class, 'store']);
    
    // New Action endpoint: Mark messages as read when clicking a chat row
    Route::post('/messages/{senderId}/read', [MessageController::class, 'markAsRead']);

    // WebRTC Signaling Endpoint
    Route::post('/webrtc/signal', [WebRTCSignalingController::class, 'signal'])->name('webrtc.signal');

    // Profile Settings Routes
    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');
});

require __DIR__.'/auth.php';