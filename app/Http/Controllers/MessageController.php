<?php


namespace App\Http\Controllers;

use App\Models\Message;
use App\Models\User;
use App\Events\MessageSent;
use Illuminate\Http\Request;

class MessageController extends Controller
{
    // Fetch conversation history with a specific user
    public function index($receiverId)
    {
        $myId = auth()->id();

        $messages = Message::with('user')
            ->where(function($query) use ($myId, $receiverId) {
                $query->where('user_id', $myId)->where('receiver_id', $receiverId);
            })
            ->orWhere(function($query) use ($myId, $receiverId) {
                $query->where('user_id', $receiverId)->where('receiver_id', $myId);
            })
            ->orderBy('created_at', 'asc')
            ->get();

        return response()->json($messages);
    }

    // Save individual message
    public function store(Request $request)
    {
        $request->validate([
            'receiver_id' => 'required|exists:users,id',
            'text' => 'required|string'
        ]);

        $message = $request->user()->messages()->create([
            'receiver_id' => $request->receiver_id,
            'text' => $request->text
        ]);

        // FIX: Load the user relationship BEFORE broadcasting over the WebSocket
        $message->load('user');

        // Broadcast to the private channel safely now with full user data!
        broadcast(new MessageSent($message))->toOthers();

        return response()->json($message);
    }
    public function markAsRead($senderId)
{
    Message::where('user_id', $senderId)
        ->where('receiver_id', auth()->id())
        ->where('is_read', false)
        ->update(['is_read' => true]);

    return response()->json(['success' => true]);
}
}